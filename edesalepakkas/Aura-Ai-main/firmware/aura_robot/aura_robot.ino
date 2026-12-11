#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <Servo.h>

// Servo uses TX and echo uses RX, so Serial is NOT used. Unplug both while uploading.
const char* ssid = "AURA_ROBOT";
const char* password = "12345678";
ESP8266WebServer server(80);

#define LF_IN1 D1
#define LF_IN2 D2
#define LB_IN1 D5
#define LB_IN2 D6
#define RF_IN1 D0
#define RF_IN2 D3
#define RB_IN1 D4
#define RB_IN2 D7
#define TRIG D8
#define ECHO 3
#define SERVO_PIN 1

Servo auraServo;
const long obstacleDistance = 20;  // cm
long distanceCm = 999;             // 999 = no echo
String motion = "Stopped";
bool autoMode = false;
unsigned long lastScan = 0;

void side(int a1, int a2, int b1, int b2, int dir) {  // 1 forward, -1 back, 0 stop
  digitalWrite(a1, dir == 1); digitalWrite(a2, dir == -1);
  digitalWrite(b1, dir == 1); digitalWrite(b2, dir == -1);
}
void drive(int l, int r, const char* label) {
  side(LF_IN1, LF_IN2, LB_IN1, LB_IN2, l);
  side(RF_IN1, RF_IN2, RB_IN1, RB_IN2, r);
  motion = label;
}
void stopRobot() { drive(0, 0, "Stopped"); }
void forward()   { if (distanceCm <= obstacleDistance) stopRobot(); else drive(1, 1, "Moving forward"); }
void backward()  { drive(-1, -1, "Moving backward"); }
void left()      { drive(0, 1, "Turning left"); }
void right()     { drive(1, 0, "Turning right"); }

long getDistance() {
  digitalWrite(TRIG, LOW); delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);
  return us == 0 ? 999 : us * 0.034 / 2;
}

void pauseFor(unsigned long ms) {  // wait but keep answering the phone
  unsigned long start = millis();
  while (millis() - start < ms) { server.handleClient(); delay(5); }
}
long look(int angle) { auraServo.write(angle); pauseFor(450); return getDistance(); }

void avoid() {
  stopRobot();
  long l = look(0), r = look(180);
  auraServo.write(90);
  if (!autoMode) return;
  if (l > r) left(); else right();
  pauseFor(500);
  if (autoMode) stopRobot();
  pauseFor(200);
}

const char PAGE[] PROGMEM = R"rawliteral(
<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="text-align:center;font-family:Arial"><h1>AURA ROBOT</h1><div id="b"></div><h3 id="s"></h3>
<script>
[['F','FORWARD'],['L','LEFT'],['S','STOP'],['R','RIGHT'],['B','BACKWARD'],['A','AUTO'],
['SL','SERVO LEFT'],['SC','SERVO CENTRE'],['SR','SERVO RIGHT']].forEach(c=>{
const x=document.createElement('button');x.textContent=c[1];x.style='width:120px;height:60px;margin:6px';
x.onclick=()=>fetch('/'+c[0]);b.appendChild(x)});
setInterval(()=>fetch('/status').then(r=>r.json()).then(d=>s.textContent=d.motor+' | '+d.distance+' cm'),1000);
</script>)rawliteral";

void reply(const char* text) { server.send(200, "text/plain", text); }
void move(void (*action)(), const char* text) { autoMode = false; action(); reply(text); }

void setup() {
  int outputs[] = {LF_IN1, LF_IN2, LB_IN1, LB_IN2, RF_IN1, RF_IN2, RB_IN1, RB_IN2, TRIG};
  for (int pin : outputs) pinMode(pin, OUTPUT);
  pinMode(ECHO, INPUT);
  stopRobot();
  auraServo.attach(SERVO_PIN, 500, 2400);
  auraServo.write(90);
  WiFi.softAP(ssid, password);

  server.on("/", []() { server.send_P(200, "text/html", PAGE); });
  server.on("/F", []() { move(forward, "FORWARD"); });
  server.on("/B", []() { move(backward, "BACKWARD"); });
  server.on("/L", []() { move(left, "LEFT"); });
  server.on("/R", []() { move(right, "RIGHT"); });
  server.on("/S", []() { move(stopRobot, "STOP"); });
  server.on("/A", []() { autoMode = true; reply("AUTO"); });
  server.on("/SL", []() { auraServo.write(0); reply("SERVO LEFT"); });
  server.on("/SC", []() { auraServo.write(90); reply("SERVO CENTRE"); });
  server.on("/SR", []() { auraServo.write(180); reply("SERVO RIGHT"); });
  server.on("/status", []() {
    bool obstacle = distanceCm <= obstacleDistance;
    server.send(200, "application/json", "{\"motor\":\"" + motion + "\",\"obstacle\":" +
      (obstacle ? "true" : "false") + ",\"distance\":" + String(distanceCm) + "}");
  });
  server.begin();
}

void loop() {
  server.handleClient();
  if (millis() - lastScan < 100) return;
  lastScan = millis();
  distanceCm = getDistance();
  bool blocked = distanceCm <= obstacleDistance;
  if (autoMode) {
    if (blocked) avoid(); else forward();
  } else if (blocked && motion == "Moving forward") stopRobot();
}
