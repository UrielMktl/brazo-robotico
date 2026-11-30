# Brazo Robotico - App con Camara

Control de un brazo robotico (ESP32 + 4 servos MG90S) desde el telefono:
- **Modo Manual**: sliders y botones para mover Base, Mano A, Mano B y Pinzas.
- **Modo Automatico**: usa la camara del telefono para detectar tapitas por color (rojo, azul, verde, amarillo) y las recoge y coloca en la base del color correspondiente.

## Estructura
- `index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`: App web progresiva (PWA) que se puede instalar en el movil.
- `firmware/brazo_esp32.ino`: Firmware del ESP32 (crea la red Wi-Fi `Brazo_Robotico_ESP32`).

## Como usar
1. Sube el firmware a la ESP32 con Arduino IDE (placa ESP32 Dev Module). Instala librerias `ESP32Servo` y `WebServer`.
2. Conecta el telefono a la red Wi-Fi `Brazo_Robotico_ESP32` (password `12345678`).
3. Abre la app (GitHub Pages o archivo local) y configura la IP `192.168.4.1`.
4. Modo Manual: mueve los servos y guarda presets en Configuracion.
5. Modo Automatico: inicia la camara, pulsa "Iniciar AUTO". Toca una tapita para calibrar color si hace falta.

## Notas tecnicas
- La camara requiere contexto seguro (HTTPS). La app se sirve por GitHub Pages.
- El control al ESP32 se hace por HTTP local; en navegadores estrictos puede requerir abrir la app localmente.
- Los presets de recogida/colocacion se calibran guardando la posicion actual de los servos.

## Repositorio / Pagina
Publicado en GitHub Pages.

## App Android
Proyecto listo para compilar en Android Studio en la carpeta `android-app/`. Abrelo y genera el APK (Build -> Build APK). Incluye la app offline y permisos de camara.
