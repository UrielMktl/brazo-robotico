#include <WiFi.h>
#include <WebServer.h>
#include <ESP32Servo.h>

// Red Wi-Fi creada por la ESP32
const char* ssid = "Brazo_Robotico_ESP32";
const char* password = "12345678";

WebServer server(80);

// 1: Base | 2: Mano A | 3: Mano B | 4: Pinzas
Servo servoBase;
Servo servoMano1;
Servo servoMano2;
Servo servoPinzas;

const int pinBase   = 13;
const int pinMano1  = 12;
const int pinMano2  = 14;
const int pinPinza  = 27;

// Ancho de pulso en microsegundos para MG90S
const int pulsoMin = 500;
const int pulsoMax = 2400;

// Limites seguros por servo
int minBase  = 0,  maxBase  = 180;
int minMano1 = 0,  maxMano1 = 100;   
int minMano2 = 0,  maxMano2 = 180;
int minPinza = 0, maxPinza = 80;   // Pinzas limitadas a 80 grados

// Posicion inicial al arrancar (respetando limites)
int angBase  = 90;
int angMano1 = 45;
int angMano2 = 90;
int angPinza = 45;

// Paso de grados por cada clic en las flechas
const int pasoGrados = 5;

const char index_html[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Control Brazo Robotico</title>
  <style>
    body { font-family: Arial, sans-serif; text-align: center; background: #121212; color: #fff; margin: 0; padding: 16px; }
    h2 { color: #00e676; margin-bottom: 14px; }
    .control { background: #1e1e1e; margin: 14px auto; padding: 16px; border-radius: 14px; max-width: 400px; box-shadow: 0 4px 10px rgba(0,0,0,0.35); }
    .titulo { font-size: 1.05em; font-weight: bold; margin-bottom: 10px; }
    .fila { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    button.flecha { width: 68px; height: 54px; font-size: 1.5em; font-weight: bold; border: none; border-radius: 10px; background: #00e676; color: #000; cursor: pointer; user-select: none; touch-action: manipulation; }
    button.flecha:active { background: #00c853; transform: scale(0.97); }
    .lectura { flex: 1; background: #121212; padding: 10px 8px; border-radius: 10px; border: 1px solid #2e2e2e; }
    .grados { font-size: 1.6em; font-weight: bold; color: #00e676; display: block; }
    .rango { font-size: 0.78em; color: #aaa; }
  </style>
</head>
<body>
  <h2>Control Brazo Robotico</h2>
  <p style="color:#aaa;font-size:.9em">Modo manual basico. Para camara y auto, usa la app web.</p>
  <div class="control"><div class="titulo">1. Base (Giro)</div><div class="fila">
    <button class="flecha" onclick="paso(1,-5)">&#9664;</button>
    <div class="lectura"><span id="v1" class="grados">90&deg;</span><span class="rango">0&deg; - 180&deg;</span></div>
    <button class="flecha" onclick="paso(1,5)">&#9654;</button></div></div>
  <div class="control"><div class="titulo">2. Mano / Articulacion A</div><div class="fila">
    <button class="flecha" onclick="paso(2,-5)">&#9664;</button>
    <div class="lectura"><span id="v2" class="grados">45&deg;</span><span class="rango">0&deg; - 100&deg;</span></div>
    <button class="flecha" onclick="paso(2,5)">&#9654;</button></div></div>
  <div class="control"><div class="titulo">3. Mano / Articulacion B</div><div class="fila">
    <button class="flecha" onclick="paso(3,-5)">&#9664;</button>
    <div class="lectura"><span id="v3" class="grados">90&deg;</span><span class="rango">0&deg; - 180&deg;</span></div>
    <button class="flecha" onclick="paso(3,5)">&#9654;</button></div></div>
  <div class="control"><div class="titulo">4. Pinzas (Abrir / Cerrar)</div><div class="fila">
    <button class="flecha" onclick="paso(4,-5)">&#9664;</button>
    <div class="lectura"><span id="v4" class="grados">45&deg;</span><span class="rango">0&deg; - 80&deg;</span></div>
    <button class="flecha" onclick="paso(4,5)">&#9654;</button></div></div>
  <script>
    const limites = {1:{min:0,max:180,val:90},2:{min:0,max:100,val:45},3:{min:0,max:180,val:90},4:{min:0,max:80,val:45}};
    function paso(servo,delta){
      const cfg=limites[servo]; let nuevo=cfg.val+delta;
      if(nuevo<cfg.min)nuevo=cfg.min; if(nuevo>cfg.max)nuevo=cfg.max; cfg.val=nuevo;
      document.getElementById("v"+servo).innerHTML=nuevo+"&deg;";
      fetch("/mover?s="+servo+"&a="+nuevo);
    }
  </script>
</body>
</html>
)rawliteral";

void handleRoot() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "text/html", index_html);
}

void handleMover() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  if (server.hasArg("s") && server.hasArg("a")) {
    int s = server.arg("s").toInt();
    int a = server.arg("a").toInt();
    switch (s) {
      case 1: angBase = constrain(a, minBase, maxBase); servoBase.write(angBase); break;
      case 2: angMano1 = constrain(a, minMano1, maxMano1); servoMano1.write(angMano1); break;
      case 3: angMano2 = constrain(a, minMano2, maxMano2); servoMano2.write(angMano2); break;
      case 4: angPinza = constrain(a, minPinza, maxPinza); servoPinzas.write(angPinza); break;
    }
  }
  server.send(200, "text/plain", "OK");
}

void handleOptions() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.send(204);
}

void setup() {
  Serial.begin(115200);
  servoBase.setPeriodHertz(50);
  servoMano1.setPeriodHertz(50);
  servoMano2.setPeriodHertz(50);
  servoPinzas.setPeriodHertz(50);
  servoBase.attach(pinBase, pulsoMin, pulsoMax);
  servoMano1.attach(pinMano1, pulsoMin, pulsoMax);
  servoMano2.attach(pinMano2, pulsoMin, pulsoMax);
  servoPinzas.attach(pinPinza, pulsoMin, pulsoMax);
  servoBase.write(angBase);
  servoMano1.write(angMano1);
  servoMano2.write(angMano2);
  servoPinzas.write(angPinza);
  WiFi.softAP(ssid, password);
  Serial.print("IP: http://");
  Serial.println(WiFi.softAPIP());
  server.on("/", handleRoot);
  server.on("/mover", HTTP_GET, handleMover);
  server.on("/mover", HTTP_OPTIONS, handleOptions);
  server.begin();
}

void loop() {
  server.handleClient();
}
