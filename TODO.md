# TODO

## Live spoilage monitor

- [x] **Serial connection and compatibility** — Provide a “Connect Arduino” button that calls `navigator.serial.requestPort()`, a baud-rate selector defaulting to 9600, a “Disconnect” button, and a Connected/Disconnected badge. Show a clear warning if `navigator.serial` is unavailable, telling the user to use Chrome or Edge on localhost or HTTPS.
- [x] **JSON stream parser** — Read newline-delimited lines through `TextDecoderStream`. Parse JSON packets with numeric `gas`, `baseline`, `temp`, `humidity`, and boolean `spoiled` fields. Ignore malformed and incomplete lines without crashing.
- [x] **Freshness state and alerts** — Show a green “FRESH” banner when `spoiled` is false and a flashing red “SPOILED - check your food” banner when it is true. Provide optional browser notifications and a beep on a transition into spoiled state.
- [x] **Sensor metrics and risk** — Show cards for current gas value, baseline, temperature, humidity, and last update time. Include a spoilage-risk meter based on `gas - baseline` as a percentage of an adjustable threshold slider, default margin 80.
- [x] **Chart and gas statistics** — Plot the last 50 gas readings in a live Chart.js line chart and include a dashed horizontal threshold line at `baseline + threshold`. Show session minimum, maximum, and average gas values.
- [x] **Serial log and file export** — Provide a toggleable raw serial log panel with timestamps. “Clear Data” resets the session readings/log; “Export CSV” downloads readings with columns `timestamp, gas, baseline, temp, humidity, spoiled`.
- [x] **Simulation mode** — Provide a toggle that generates plausible sensor readings without hardware and gradually raises gas into the spoiled state.

## Fridge inventory

- [x] **Add inventory item** — Provide a form for item name, category (`dairy`, `veg`, `fruit`, `cooked`, `meat`, `other`), quantity, date added, and expiry date.
- [x] **Persistent, sorted list** — Store items in `localStorage`. Sort the inventory table by days left. Use green badges for more than 3 days, orange badges for 3 days or fewer, and red badges for expired items.
- [x] **Inventory actions and totals** — Provide delete and “mark as used” buttons. Show top summary values for total items, expiring soon, and expired.
- [x] **Connect spoilage to inventory** — When the sensor reports spoiled, show a banner telling the user to check cooked and dairy items and visually highlight matching inventory items.

## Delivery

- [x] **Runnable, beginner-friendly project** — Deliver `index.html`, `style.css`, and `script.js` with comments, a responsive card-based interface, and brief localhost and Arduino connection instructions.
