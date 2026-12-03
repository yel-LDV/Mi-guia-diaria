# Telemetría ESP32-S3

Prototipo de telemetría con ESP32-S3 N16R8, MAX30102, un sensor de fuerza FSR, API Python/FastAPI y SQLite. La app Android lee la última muestra de la API. Las lecturas son experimentales y no sirven para diagnóstico ni para tomar decisiones médicas.

## Configurar el token

Genera un token aleatorio de al menos 32 caracteres, por ejemplo con `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Copia exactamente el mismo valor en:

- `backend/.env` (`API_TOKEN`), a partir de `backend/.env.example`.
- `firmware/include/secrets.h` (`API_TOKEN`), a partir de `firmware/include/secrets.example.h`.
- `../descarga_10.150.164.212_8000/CuidaMonitoreoApp/app/backend.properties` (`apiToken`), a partir de `backend.properties.example`.

Los archivos con credenciales locales están excluidos por `.gitignore`; no publiques el token ni lo reutilices fuera de esta red de pruebas.

## Backend y panel web

```bash
cd Telemetria/backend
cp .env.example .env
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python run.py
```

Edita `.env`: conserva `SERVER_HOST=0.0.0.0`, elige el puerto en `SERVER_PORT` y configura el token generado. La base SQLite se crea en `backend/telemetry.sqlite3` por defecto. Abre `http://<IP-DEL-SERVIDOR>:8000/` para el panel web; también están disponibles `/health` y la documentación interactiva en `/docs`.

El panel está separado en `web/index.html`, `web/styles.css` y `web/app.js`; FastAPI publica estos archivos desde el mismo origen que la API. Introduce el mismo `API_TOKEN` del backend en la página. El navegador conserva el token solo en `sessionStorage` durante la pestaña actual y consulta automáticamente las últimas lecturas y el historial cada 5 segundos. No abras el HTML como archivo local: accede a través del servidor para evitar problemas de origen y CORS.

Endpoints protegidos mediante `Authorization: Bearer <token>`:

- `POST /api/v1/telemetry`: recibe una muestra del ESP32.
- `GET /api/v1/telemetry/latest`: devuelve la última muestra.
- `GET /api/v1/telemetry/history?limit=100`: devuelve hasta 500 muestras recientes.

El panel solo presenta campos que entrega el firmware. El FSR se muestra como ADC crudo sin calibrar y las lecturas del MAX30102 son experimentales; no hay GPS, gestión de usuarios ni diagnóstico médico.

## App Android

Copia `app/backend.properties.example` como `app/backend.properties` y establece `serverHost`, `serverPort` y `apiToken`. En el emulador Android, `10.0.2.2` apunta al host de desarrollo; en un teléfono físico, usa la IP LAN del servidor. Desde `CuidaMonitoreoApp`, ejecuta `bash ./gradlew :app:assembleDebug`.

## Firmware

Copia `firmware/include/secrets.example.h` como `firmware/include/secrets.h`. Configura Wi-Fi, host/puerto accesible del backend y el mismo token. La plataforma PlatformIO selecciona el perfil `esp32-s3-n16r8` con 16 MB de flash y PSRAM OPI de 8 MB; compila/sube desde `Telemetria/firmware` con `pio run -t upload` y abre el monitor a 115200 baudios con `pio device monitor`.

Conexiones usadas por el firmware:

- MAX30102: SDA GPIO 17, SCL GPIO 18, alimentación compatible con el breakout y GND común.
- FSR: divisor analógico entre 3.3 V, FSR, GPIO 4 y una resistencia de 10 kΩ hacia GND. El backend guarda el ADC crudo de 12 bits; no representa unidades de fuerza calibradas.

## Seguridad y límites

El backend de desarrollo usa HTTP sin cifrar. El token compartido queda dentro del firmware y del APK, por lo que puede extraerse; la configuración solo evita conexiones accidentales y no es una identidad segura de dispositivo. Para datos reales se necesita TLS, credenciales distintas por dispositivo/usuario, rotación y controles de acceso; el MAX30102 y el algoritmo de ejemplo tampoco están validados como equipo médico.