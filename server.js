import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import QRCode from 'qrcode';
import { randomBytes } from 'node:crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = process.env.PORT || 3000;

const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL;
const anon = createClient(supabaseUrl, process.env.SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.APP_ORIGIN ? process.env.APP_ORIGIN.split(',').map(x=>x.trim()) : true }));
app.use(express.json({ limit: '1mb' }));
app.use(morgan('dev'));
app.use(express.static(path.join(__dirname, 'public')));

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, status, message) => res.status(status).json({ error: message });

async function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return fail(res, 401, 'Please sign in to continue.');
  const { data: { user }, error } = await admin.auth.getUser(token);
  if (error || !user) return fail(res, 401, 'Your session is invalid or expired. Please sign in again.');
  const { data: profile, error: profileError } = await admin.from('profiles').select('*').eq('id', user.id).single();
  if (profileError || !profile) return fail(res, 403, 'Your profile is not ready. Contact the administrator.');
  req.user = user;
  req.profile = profile;
  req.token = token;
  next();
}
const roles = (...allowed) => (req, res, next) => allowed.includes(req.profile.role) ? next() : fail(res, 403, 'You do not have permission to perform this action.');
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const windows = {
  morning: ['08:00','08:15','08:30','08:45','09:00','09:15','09:30','09:45','10:00','10:15','10:30','10:45'],
  afternoon: ['12:00','12:15','12:30','12:45','13:00','13:15','13:30','13:45','14:00','14:15','14:30','14:45'],
  evening: ['17:00','17:15','17:30','17:45','18:00','18:15','18:30','18:45','19:00','19:15','19:30','19:45']
};
const labelTime = (t) => {
  const [h,m]=t.split(':').map(Number), suffix=h>=12?'PM':'AM', hr=(h%12)||12;
  return `${String(hr).padStart(2,'0')}:${String(m).padStart(2,'0')} ${suffix}`;
};
const bundleId = () => `LDR-${cryptoRandom()}`;
function cryptoRandom() {
  return randomBytes(16).toString('hex').toUpperCase();
}
function dateToday() { return new Date().toISOString().slice(0,10); }

app.get('/api/health', (_req,res)=>res.json({ status:'ok', app:'Laundry Day Roulette', timestamp:new Date().toISOString() }));

// Auth: Supabase Auth handles password hashing, verification and sessions.
app.post('/api/auth/signup', asyncRoute(async (req,res)=>{
  const { email, password, full_name, hostel, room_number } = req.body || {};
  if (!email || !password || !full_name || !hostel || !room_number) return fail(res,400,'Email, password, full name, hostel and room number are required.');
  if (String(password).length < 8) return fail(res,400,'Password must contain at least 8 characters.');
  const { data, error } = await anon.auth.signUp({ email, password, options: { data: { full_name, hostel, room_number }, emailRedirectTo: process.env.PUBLIC_APP_URL || 'http://localhost:3000' } });
  if (error) return fail(res,400,error.message);
  res.status(201).json({ message:'Account created. If email confirmation is enabled, verify your email before signing in.', user:data.user, session:data.session });
}));
app.post('/api/auth/resend-verification', asyncRoute(async (req,res)=>{
  const { email } = req.body || {};
  if (!email) return fail(res,400,'Enter the email address you used to create your account.');
  const { error } = await anon.auth.resend({ type:'signup', email, options:{ emailRedirectTo:process.env.PUBLIC_APP_URL || 'http://localhost:3000' } });
  if (error) return fail(res,400,error.message);
  res.json({ message:'A new verification email has been requested. Check your inbox and Spam folder.' });
}));
app.post('/api/auth/login', asyncRoute(async (req,res)=>{
  const { email, password } = req.body || {};
  if (!email || !password) return fail(res,400,'Email and password are required.');
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (error) return fail(res,401,error.message);
  let { data: profile } = await admin.from('profiles').select('*').eq('id',data.user.id).maybeSingle();
  if (!profile) {
    const meta=data.user.user_metadata||{};
    const created=await admin.from('profiles').upsert({
      id:data.user.id,
      full_name:meta.full_name||data.user.email?.split('@')[0]||'Student',
      hostel:meta.hostel||'',
      room_number:meta.room_number||'',
      role:'student'
    },{onConflict:'id'}).select('*').single();
    if (created.error) return fail(res,500,`Your email is verified, but your student profile could not be created: ${created.error.message}. Run the profile repair SQL in Supabase.`);
    profile=created.data;
  }
  res.json({ user:data.user, profile, session:data.session });
}));
app.get('/api/auth/me', auth, (req,res)=>res.json({ user:req.user, profile:req.profile }));
app.post('/api/auth/logout', auth, asyncRoute(async (req,res)=>{
  await anon.auth.signOut({ scope:'local' });
  res.json({ message:'Signed out. Clear the access token in your browser.' });
}));

// Public operating availability. Capacity is counted on the server, never trusted from the browser.
app.get('/api/availability', asyncRoute(async (req,res)=>{
  const date = req.query.date || dateToday();
  if (!validDate(date)) return fail(res,400,'Date must use YYYY-MM-DD.');
  const [{data:machines,error:mErr},{data:slots,error:sErr}] = await Promise.all([
    admin.from('machines').select('id,machine_code,machine_type,status').eq('is_active',true),
    admin.from('slots').select('id,start_time,end_time,capacity,reserved_count,is_open').eq('service_date',date).order('start_time')
  ]);
  if (mErr || sErr) return fail(res,500,'Could not load availability. Check that the Supabase SQL setup has been run.');
  const availableMachines = (machines||[]).filter(m=>m.status==='available').length;
  res.json({ date, machines:machines||[], machine_summary:{ total:(machines||[]).length, available:availableMachines, in_use:(machines||[]).filter(m=>m.status==='in_use').length, maintenance:(machines||[]).filter(m=>m.status==='maintenance').length }, slots:slots||[] });
}));
app.get('/api/slots', asyncRoute(async (req,res)=>{
  const { date, window } = req.query;
  if (!validDate(date) || !windows[window]) return fail(res,400,'Provide a valid date and window: morning, afternoon or evening.');
  const start=windows[window][0], end=windows[window].at(-1);
  const { data, error } = await admin.from('slots').select('*').eq('service_date',date).gte('start_time',start).lte('start_time',end).eq('is_open',true).order('start_time');
  if (error) return fail(res,500,'Could not load slots. Generate slots for this date first.');
  res.json({ date, window, slots:(data||[]).map(s=>({...s, remaining:Math.max(0,s.capacity-s.reserved_count), label:labelTime(s.start_time)})) });
}));

app.post('/api/bookings', auth, asyncRoute(async (req,res)=>{
  const { service_date, slot_id, wash_type, bag_size } = req.body || {};
  if (!validDate(service_date) || !slot_id || !['regular','delicate','heavy','quick'].includes(wash_type) || !['small','medium','large'].includes(bag_size)) return fail(res,400,'Invalid booking details.');
  if (service_date < dateToday()) return fail(res,400,'You cannot book a date in the past.');
  // RPC performs the capacity check and insert in one database transaction to avoid overbooking.
  const id = bundleId();
  const { data, error } = await admin.rpc('create_laundry_booking', {
    p_student_id:req.user.id, p_slot_id:slot_id, p_bundle_id:id, p_wash_type:wash_type, p_bag_size:bag_size
  });
  if (error) return fail(res,409,error.message || 'This slot is no longer available. Please choose another.');
  const booking = Array.isArray(data) ? data[0] : data;
  res.status(201).json({ message:'Booking confirmed.', booking });
}));
app.get('/api/bookings/me', auth, asyncRoute(async (req,res)=>{
  const { data,error } = await admin.from('bookings').select('*, slots(service_date,start_time,end_time)').eq('student_id',req.user.id).order('created_at',{ascending:false});
  if(error) return fail(res,500,error.message);
  res.json({ bookings:data||[] });
}));
app.get('/api/bookings/:bundleId', auth, asyncRoute(async (req,res)=>{
  const { data,error } = await admin.from('bookings').select('*, slots(service_date,start_time,end_time), booking_events(old_status,new_status,note,created_at)').eq('bundle_id',req.params.bundleId).single();
  if(error || !data) return fail(res,404,'Bundle ID not found.');
  if(req.profile.role==='student' && data.student_id!==req.user.id) return fail(res,403,'You can only track your own laundry.');
  res.json({ booking:data });
}));
app.post('/api/bookings/:bundleId/cancel', auth, asyncRoute(async (req,res)=>{
  const { data:booking,error:lookup } = await admin.from('bookings').select('*').eq('bundle_id',req.params.bundleId).single();
  if(lookup || !booking) return fail(res,404,'Booking not found.');
  if(req.profile.role==='student' && booking.student_id!==req.user.id) return fail(res,403,'You can only cancel your own booking.');
  if(!['booked'].includes(booking.status)) return fail(res,409,'Only bookings that are still Booked can be cancelled.');
  const {data,error}=await admin.rpc('cancel_laundry_booking',{p_booking_id:booking.id,p_actor_id:req.user.id});
  if(error) return fail(res,400,error.message);
  res.json({message:'Booking cancelled.',booking:data});
}));

// Public QR tracking page API. Bundle IDs are long random references; only non-sensitive progress fields are exposed.
app.get('/api/public/track/:bundleId', asyncRoute(async(req,res)=>{
  const bundle=String(req.params.bundleId||'').toUpperCase();
  if(!/^LDR-[A-F0-9]{12,32}$/.test(bundle)) return fail(res,400,'Invalid Bundle ID.');
  const {data,error}=await admin.from('bookings')
    .select('bundle_id,status,wash_type,bag_size,created_at,slots(service_date,start_time,end_time)')
    .eq('bundle_id',bundle).maybeSingle();
  if(error) return fail(res,500,'Could not load tracking information.');
  if(!data) return fail(res,404,'Booking not found. Check the QR code or Bundle ID.');
  res.set('Cache-Control','no-store');
  res.json({booking:data});
}));

// Staff operations
app.get('/api/staff/bookings', auth, roles('staff','admin'), asyncRoute(async (req,res)=>{
  const date=req.query.date||dateToday();
  if(!validDate(date)) return fail(res,400,'Invalid date.');
  const {data,error}=await admin.from('bookings').select('*, profiles(full_name,hostel,room_number), slots(service_date,start_time,end_time)').eq('slots.service_date',date).order('created_at');
  if(error) return fail(res,500,error.message);
  res.json({bookings:data||[]});
}));
app.patch('/api/staff/bookings/:bundleId/status', auth, roles('staff','admin'), asyncRoute(async (req,res)=>{
  const {status,note=''}=req.body||{};
  const allowed=['received','washing','ready','picked_up'];
  if(!allowed.includes(status)) return fail(res,400,'Status must be received, washing, ready or picked_up.');
  const {data,error}=await admin.rpc('update_booking_status',{p_bundle_id:req.params.bundleId,p_new_status:status,p_actor_id:req.user.id,p_note:String(note).slice(0,500)});
  if(error) return fail(res,400,error.message);
  // Optional transactional email notification. Status update still succeeds if email delivery fails.
  if (process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
    try {
      const { data: row } = await admin.from('bookings').select('bundle_id,student_id,profiles(full_name)').eq('bundle_id',req.params.bundleId).single();
      const { data: authUser } = await admin.auth.admin.getUserById(row.student_id);
      const email = authUser?.user?.email;
      if (email) {
        const label = status.replace('_',' ').toUpperCase();
        await fetch('https://api.resend.com/emails', {
          method:'POST',
          headers:{'Authorization':`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},
          body:JSON.stringify({
            from:process.env.EMAIL_FROM,
            to:[email],
            subject:`Laundry update: ${label}`,
            html:`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17312e"><h2>Laundry Day Roulette</h2><p>Hello ${String(row.profiles?.full_name||'Student').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))},</p><p>Your laundry booking <strong>${row.bundle_id}</strong> is now <strong>${label}</strong>.</p><p>Open Laundry Day Roulette to view the latest status.</p></div>`
          })
        });
      }
    } catch (mailError) { console.error('Notification email failed:',mailError.message); }
  }
  res.json({message:'Booking status updated.',booking:data});
}));
app.get('/api/staff/machines',auth,roles('staff','admin'),asyncRoute(async(req,res)=>{
  const {data,error}=await admin.from('machines').select('*').order('machine_code');
  if(error)return fail(res,500,error.message);res.json({machines:data||[]});
}));
app.patch('/api/staff/machines/:id',auth,roles('staff','admin'),asyncRoute(async(req,res)=>{
  const {status}=req.body||{};if(!['available','in_use','maintenance'].includes(status))return fail(res,400,'Invalid machine status.');
  const {data,error}=await admin.from('machines').update({status}).eq('id',req.params.id).select().single();
  if(error)return fail(res,400,error.message);res.json({machine:data});
}));

app.get('/api/bookings/:bundleId/qr',auth,asyncRoute(async(req,res)=>{
  const {data,error}=await admin.from('bookings').select('bundle_id,student_id').eq('bundle_id',req.params.bundleId).single();
  if(error||!data)return fail(res,404,'Booking not found.');
  if(req.profile.role==='student'&&data.student_id!==req.user.id)return fail(res,403,'Not your booking.');
  const base=(process.env.PUBLIC_APP_URL||'http://localhost:3000').replace(/\/+$/,'');
  const target=`${base}/track.html?bundle=${encodeURIComponent(data.bundle_id)}`;
  const dataUrl=await QRCode.toDataURL(target,{width:380,margin:2,errorCorrectionLevel:'H'});
  res.json({bundle_id:data.bundle_id,qr_data_url:dataUrl,track_url:target});
}));

// Generate today's and tomorrow's 15-minute slots. Admin-only endpoint.
app.post('/api/admin/slots/generate',auth,roles('admin'),asyncRoute(async(req,res)=>{
  const {date,capacity=3}=req.body||{};if(!validDate(date)||!Number.isInteger(capacity)||capacity<1||capacity>50)return fail(res,400,'Provide date and capacity (1–50).');
  const rows=[];
  for(const [window,times] of Object.entries(windows))for(const time of times){
    const [h,m]=time.split(':').map(Number);const endMin=h*60+m+15;const end=`${String(Math.floor(endMin/60)).padStart(2,'0')}:${String(endMin%60).padStart(2,'0')}:00`;
    rows.push({service_date:date,start_time:`${time}:00`,end_time:end,window_name:window,capacity,reserved_count:0,is_open:true});
  }
  const {data,error}=await admin.from('slots').upsert(rows,{onConflict:'service_date,start_time',ignoreDuplicates:true}).select();
  if(error)return fail(res,400,error.message);res.json({message:'Slot generation complete.',inserted:data?.length??0});
}));

app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.use((err,_req,res,_next)=>{console.error(err);res.status(500).json({error:'Unexpected server error.'});});

app.listen(PORT,'0.0.0.0',()=>console.log(`Laundry Day Roulette running on port ${PORT}; use your laptop IPv4 address for phone access.`));
