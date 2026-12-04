# Smart Fridge Monitor

A responsive, single-page fridge dashboard built with HTML, CSS, and vanilla JavaScript. Part one reads an Arduino Uno's gas, baseline, temperature, humidity, and spoilage status over Web Serial. Part two keeps an expiry-sorted food inventory in this browser's `localStorage`. Chart.js is loaded from jsDelivr.

## Run locally

1. Install Python 3 if needed.
2. From this folder, run `./run-local.sh`, or use `python3 -m http.server 3000 --bind 127.0.0.1`.
3. Open [http://localhost:3000](http://localhost:3000) in a current Google Chrome or Microsoft Edge browser.
4. An internet connection is needed to load Chart.js and the optional web fonts. The dashboard files and saved inventory remain local.

Web Serial requires a supported Chromium browser and a secure context. `localhost` qualifies. For other hosts, use HTTPS; an ordinary LAN IP over HTTP is not a secure context.

## Arduino JSON format

Choose the same baud rate in the dashboard and your sketch. The default is 9600. Each serial line must be one complete JSON object followed by a newline:

```json
{"gas":412,"baseline":330,"temp":4.0,"humidity":55,"spoiled":false}
```

The JSON keys `gas`, `baseline`, `temp`, and `humidity` must contain finite numbers; `spoiled` must be a boolean. In this beginner example, `gas` is the raw `A0` ADC count, so the dashboard labels it in ADC units rather than calibrated ppm. Replace `baseline`, temperature, humidity, and spoilage threshold with your sensor's calibration and temperature/humidity readings:

```cpp
const int gasPin = A0;
const int spoilageMargin = 80;
const int baseline = 330;

void setup() {
  Serial.begin(9600);
}

void loop() {
  int gas = analogRead(gasPin);
  float temp = 4.0;       // Replace with your temperature sensor reading
  float humidity = 55.0;  // Replace with your humidity sensor reading
  bool spoiled = (gas - baseline) >= spoilageMargin;

  Serial.print("{\"gas\":"); Serial.print(gas);
  Serial.print(",\"baseline\":"); Serial.print(baseline);
  Serial.print(",\"temp\":"); Serial.print(temp, 1);
  Serial.print(",\"humidity\":"); Serial.print(humidity, 1);
  Serial.print(",\"spoiled\":"); Serial.print(spoiled ? "true" : "false");
  Serial.println("}"); // Sends the newline that terminates each packet
  delay(1000);
}
```

Close the Arduino IDE Serial Monitor or any other program that has the USB serial port open. Click **Connect Arduino**, select the Uno's port in the browser prompt, and check the Connected badge. Change the spoilage margin with the threshold slider; the risk meter and chart's dashed baseline-plus-threshold line follow it.

## Using the monitor and inventory

**Simulation Mode** produces sample readings whose gas level gradually rises through the spoiled threshold and later cycles back down. **Browser notification** asks for permission when enabled; **Sound alert** beeps when a new spoiled state arrives. Alerts occur on a transition into the spoiled state rather than on every packet.

The raw serial log can be shown or hidden. Valid and malformed complete lines are timestamped; incomplete lines without a newline are discarded. **Clear Data** clears the sensor session and serial log. **Export CSV** downloads all valid sensor packets with columns `timestamp,gas,baseline,temp,humidity,spoiled`.

Add inventory with a name, category, quantity, date added, and expiry date. The table sorts by nearest expiry. Green badges mean more than three days remain, orange means zero to three days remain, and red means expired. **Mark as used** and **Delete** remove an item. If the sensor reports SPOILED, dairy and cooked-food rows are highlighted. Inventory is stored in this browser's local storage; clearing browser storage removes it.

## Files

- `index.html` — page structure and Chart.js include
- `style.css` — responsive card-based styling
- `script.js` — serial parser, chart, alerts, simulation, CSV export, and inventory
- `manus-routes.json` — route manifest for the managed preview
- `run-local.sh` — Python localhost server launcher
