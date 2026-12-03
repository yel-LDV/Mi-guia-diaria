#include <Wire.h>
#include "MAX30105.h"     // Librería del sensor MAX30102 / MAX30105
#include <TinyGPS++.h>
#include <HardwareSerial.h>

// Instancia del sensor biométrico
MAX30105 particleSensor;

// Instancia del GPS Neo-6M en Serial 2 (RX: 16, TX: 15)
HardwareSerial GPSStream(2);
TinyGPSPlus gps;

// Pin analógico para el sensor FSR de presión
const int FSR_PIN = 4;

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("==================================================");
  Serial.println("   SISTEMA INTEGRADO DE PLANTILLA - TELEMETRIA   ");
  Serial.println("==================================================");

  // 1. Configurar pin del FSR
  pinMode(FSR_PIN, INPUT);

  // 2. Inicializar I2C para el MAX30102 (SDA: 17, SCL: 18)
  Wire.begin(17, 18);
  if (!particleSensor.begin(Wire, I2C_SPEED_FAST)) {
    Serial.println("[AVISO] MAX30102 no detectado. Revisa las conexiones I2C.");
  } else {
    Serial.println("[OK] MAX30102 conectado correctamente.");
    particleSensor.setup(); // Configuración predeterminada de fábrica
    particleSensor.setPulseAmplitudeRed(0x0A); // Ajuste de brillo LED rojo
    particleSensor.setPulseAmplitudeGreen(0);  // Apagar verde si no se usa
  }

  // 3. Inicializar el GPS Neo-6M a su velocidad estándar de fábrica de 9600 baudios
  GPSStream.begin(9600, SERIAL_8N1, 16, 15);
  Serial.println("[OK] GPS Neo-6M inicializado en Serial 2 (GPIO 16/15).");
  Serial.println("==================================================");
}

void loop() {
  // --- 1. Lecturas de los sensores ---
  int fsrValue = analogRead(FSR_PIN);
  long irValue = particleSensor.getIR(); // Valor Infrarrojo (detecta presencia de pie/dedo)

  while (GPSStream.available() > 0) {
    gps.encode(GPSStream.read());
  }

  // --- 2. Estructura de impresión limpia tipo paquete ---
  Serial.println("--------------------------------------------------");
  Serial.print("[PAQUETE DE DATOS] ");

  // Bloque FSR (Presión)
  Serial.print("FSR: [");
  Serial.print(fsrValue);
  Serial.print("] | ");

  // Bloque MAX30102 (Biométrico)
  Serial.print("IR: [");
  Serial.print(irValue);
  if (irValue < 50000) {
    Serial.print(" - Sin contacto] | ");
  } else {
    Serial.print(" - ¡Dedo/Pie detectado!] | ");
  }

  // Bloque GPS (Satélites y Posición)
  Serial.print("GPS: Sats: ");
  Serial.print(gps.satellites.value());
  Serial.print(" | ");

  if (gps.location.isValid()) {
    Serial.print("Lat: ");
    Serial.print(gps.location.lat(), 6);
    Serial.print(", Lon: ");
    Serial.print(gps.location.lng(), 6);
  } else {
    Serial.print("Buscando posición...");
  }

  Serial.println();
  delay(500); // Pausa limpia de medio segundo entre paquetes
}