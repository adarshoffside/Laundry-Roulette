# Project explanation — Laundry Day Roulette

## Problem
Hostel students often walk to shared laundry facilities without knowing whether machines or counter capacity are available. Peak-hour queues and poor bag identification can waste time and create collection confusion.

## Solution
A centralized platform where students:
1. Check laundry-centre machine availability.
2. Choose a broad preference window.
3. Reserve a precise 15-minute drop-off slot.
4. Receive a unique Bundle ID and QR code.
5. Track laundry through Booked → Received → Washing → Ready → Picked up.

Staff members:
- View the day's queue.
- Receive and tag physical bags.
- Update the status as laundry moves through the process.
- Verify the Bundle ID during collection.

Administrators:
- Manage user roles, machines and slot capacity.
- Generate booking slots for each service date.

## Why the name?
- **Laundry Day** refers to the familiar recurring hostel chore.
- **Roulette** describes the uncertainty students face when they go to a laundry counter without knowing whether it is crowded or whether capacity is available.
- The product's purpose is to replace this gamble with transparent availability, scheduled drop-off and traceable pickup.

## Design decisions from the supplied wireframe
- Home and live availability screen.
- Broad windows (Morning / Afternoon / Evening) rather than rigid user-facing 5-minute choices.
- Exact 15-minute drop-off allocation.
- Unique Bundle ID on confirmation.
- Alternative slot options when capacity is full.
- Three-point bag preparation idea: verify item count, empty pockets, display Bundle ID.
- Operational traceability from booking to pickup.

## Prototype vs live system
The full-stack code uses database-backed availability and bookings. However, machine availability is still manually updated by staff/admin; it does not automatically connect to physical washer hardware. The QR code identifies a booking but does not itself prove identity or ownership. Actual SMS/email notification delivery needs a configured provider and implementation. Confirm actual hostel hours, machine count, bag capacity, wash pricing, cancellation rules and staff procedures before a live pilot.
