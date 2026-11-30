# App Android (Brazo Robotico)

Proyecto Android Studio que empaqueta la app web (HTML/CSS/JS) en un APK instalable.

## Como compilar el APK
1. Instala Android Studio (https://developer.android.com/studio) y el Android SDK (API 34).
2. Abre la carpeta `android-app` en Android Studio ("Open an existing project").
3. Espera a que Gradle sincronice (descarga dependencias; requiere internet la primera vez).
4. Menu: Build -> Build Bundle(s) / APK(s) -> Build APK(s).
5. El APK queda en `app/build/outputs/apk/debug/app-debug.apk`.

## Notas
- La app carga `file:///android_asset/www/index.html` (la app offline incluida).
- Permisos: camara e internet (para controlar el ESP32 por HTTP).
- `usesCleartextTraffic="true"` permite llamadas HTTP al ESP32.
- Si la camara no inicia, acepta el permiso cuando la app lo solicite.

## Instalar en el telefono
Copia el APK al telefono e instalalo (activa "Origenes desconocidos" si lo pide).
