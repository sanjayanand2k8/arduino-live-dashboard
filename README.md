# Arduino Live Dashboard

A single-page sensor dashboard built with HTML, CSS, and vanilla JavaScript. It connects to an Arduino Uno through the browser's Web Serial API, plots readings in real time, calculates session statistics, logs incoming lines, and exports CSV. Simulation mode lets you explore the dashboard without hardware.

## Run locally

1. Install Python 3 if it is not already available.
2. In this project folder, start the included local server script:

   ```bash
   ./run-local.sh
   ```

   Or run the equivalent command directly: `python3 -m http.server 3000 --bind 127.0.0.1`.

3. Open [http://localhost:3000](http://localhost:3000) in a current version of Google Chrome or Microsoft Edge.
4. The chart library is loaded from jsDelivr, so an internet connection is needed for the chart. The other application code is served locally.

Web Serial is available in supported Chromium browsers on secure origins. `localhost` qualifies; a plain LAN IP or ordinary HTTP website does not. Use HTTPS when hosting the page anywhere other than localhost.

## Connect an Arduino Uno

1. Upload a sketch that writes one complete reading per line to the Uno. Set `Serial.begin(...)` to the baud rate selected on the page (9600 by default).
2. Connect the Uno over USB. Close the Arduino IDE Serial Monitor or any other application that already has the port open.
3. Choose the matching baud rate, click **Connect Arduino**, and select the Uno's USB serial port in the browser permission picker.
4. Incoming newline-terminated numeric values (for example `512` or `28.4`) and JSON objects containing numeric fields (for example `{"temp":28.4,"humidity":62}`) are parsed automatically. If a JSON object contains multiple numbers, the display selects `value`, `reading`, `temp`, `temperature`, `humidity`, or `pressure` in that order, then the first numeric property. Other numeric fields remain visible in the raw log.

Minimal numeric-reading sketch:

```cpp
void setup() {
  Serial.begin(9600);
}

void loop() {
  int sensorValue = analogRead(A0);
  Serial.println(sensorValue); // Serial.println terminates each packet with a newline
  delay(250);
}
```

For JSON, print a complete object followed by a newline, for example:

```cpp
Serial.println("{\"temp\":28.4,\"humidity\":62}");
```

## Dashboard controls

- **Test with Simulated Data** starts or stops a changing sample temperature stream. Starting simulation closes an active serial connection; stopping it keeps readings already collected in the session.
- **Reading unit** is editable beside the live value.
- **Show serial log** expands the timestamped raw-line monitor. Malformed complete lines are shown there but do not affect the chart or statistics. Incomplete lines without a newline are ignored.
- **Clear Data** clears both the current-session readings and serial log without disconnecting the source.
- **Export CSV** downloads the complete current session as `timestamp,value`; it includes all readings, not only the chart's most recent 50 points.

## Project files

- `index.html` — dashboard structure and Chart.js include
- `styles.css` — responsive visual system and layout
- `app.js` — Web Serial stream, parser, statistics, chart, log, export, and simulation
- `manus-routes.json` — route manifest for the web preview
