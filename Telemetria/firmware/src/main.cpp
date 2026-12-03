#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <Wire.h>
#include <ArduinoJson.h>
#include <MAX30105.h>
#include <spo2_algorithm.h>

#include "secrets.h"

namespace {

constexpr uint8_t kSdaPin = 17;
constexpr uint8_t kSclPin = 18;
constexpr uint8_t kForcePin = 4;
constexpr int32_t kBufferLength = 100;
constexpr uint32_t kSampleTimeoutMs = 3000;
constexpr uint32_t kReconnectIntervalMs = 10000;

MAX30105 pulseOximeter;
bool pulseOximeterReady = false;
uint32_t lastReconnectAttempt = 0;

bool readOximeter(
    int32_t& heartRate,
    int32_t& spo2,
    uint32_t& infraredRaw,
    uint32_t& redRaw
) {
    uint32_t infraredSamples[kBufferLength];
    uint32_t redSamples[kBufferLength];

    for (int32_t sample = 0; sample < kBufferLength; ++sample) {
        const uint32_t waitStarted = millis();
        while (!pulseOximeter.available()) {
            pulseOximeter.check();
            if (millis() - waitStarted >= kSampleTimeoutMs) {
                return false;
            }
            delay(1);
        }

        redSamples[sample] = pulseOximeter.getRed();
        infraredSamples[sample] = pulseOximeter.getIR();
        redRaw = redSamples[sample];
        infraredRaw = infraredSamples[sample];
        pulseOximeter.nextSample();
    }

    int8_t validHeartRate = 0;
    int8_t validSpo2 = 0;
    maxim_heart_rate_and_oxygen_saturation(
        infraredSamples,
        kBufferLength,
        redSamples,
        &spo2,
        &validSpo2,
        &heartRate,
        &validHeartRate
    );

    if (!validHeartRate || heartRate < 25 || heartRate > 240) {
        heartRate = -1;
    }
    if (!validSpo2 || spo2 < 50 || spo2 > 100) {
        spo2 = -1;
    }
    return true;
}

void sendTelemetry(
    int32_t heartRate,
    int32_t spo2,
    uint16_t forceRaw,
    uint32_t infraredRaw,
    uint32_t redRaw
) {
    if (WiFi.status() != WL_CONNECTED) {
        Serial.println("[RED] Sin conexión Wi-Fi; paquete no enviado.");
        return;
    }

    const String url = String("http://") + SERVER_HOST + ":" + SERVER_PORT + "/api/v1/telemetry";
    WiFiClient client;
    HTTPClient http;
    if (!http.begin(client, url)) {
        Serial.println("[API] No se pudo abrir la conexión HTTP.");
        return;
    }

    StaticJsonDocument<384> document;
    document["device_id"] = DEVICE_ID;
    if (heartRate >= 0) {
        document["heart_rate_bpm"] = heartRate;
    } else {
        document["heart_rate_bpm"] = nullptr;
    }
    if (spo2 >= 0) {
        document["spo2_percent"] = spo2;
    } else {
        document["spo2_percent"] = nullptr;
    }
    document["force_raw"] = forceRaw;
    document["infrared_raw"] = infraredRaw;
    document["red_raw"] = redRaw;

    String body;
    serializeJson(document, body);
    String authorization = "Bearer ";
    authorization += API_TOKEN;
    http.addHeader("Content-Type", "application/json");
    http.addHeader("Authorization", authorization);
    http.setConnectTimeout(3000);
    http.setTimeout(3000);

    const int responseCode = http.POST(body);
    Serial.printf("[API] HTTP %d; FSR ADC=%d, FC=%ld, SpO2=%ld\n",
                  responseCode,
                  static_cast<int>(forceRaw),
                  static_cast<long>(heartRate),
                  static_cast<long>(spo2));
    http.end();
}

void reconnectWiFiIfNeeded() {
    if (WiFi.status() == WL_CONNECTED || millis() - lastReconnectAttempt < kReconnectIntervalMs) {
        return;
    }
    lastReconnectAttempt = millis();
    Serial.println("[RED] Reintentando conexión Wi-Fi...");
    WiFi.reconnect();
}

}  // namespace

void setup() {
    Serial.begin(115200);
    delay(500);
    analogReadResolution(12);
    pinMode(kForcePin, INPUT);

    Wire.begin(kSdaPin, kSclPin);
    pulseOximeterReady = pulseOximeter.begin(Wire, I2C_SPEED_FAST);
    if (pulseOximeterReady) {
        pulseOximeter.setup(60, 4, 2, 100, 411, 4096);
        pulseOximeter.setPulseAmplitudeRed(0x0A);
        pulseOximeter.setPulseAmplitudeIR(0x0A);
        pulseOximeter.setPulseAmplitudeGreen(0);
        Serial.println("[SENSOR] MAX30102 listo en SDA=17, SCL=18.");
    } else {
        Serial.println("[SENSOR] MAX30102 no detectado; se enviará FSR sin pulso/SpO2.");
    }

    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    lastReconnectAttempt = millis();
    Serial.printf("[RED] Conectando a Wi-Fi; API http://%s:%d\n", SERVER_HOST, SERVER_PORT);
}

void loop() {
    reconnectWiFiIfNeeded();

    int32_t heartRate = -1;
    int32_t spo2 = -1;
    uint32_t infraredRaw = 0;
    uint32_t redRaw = 0;
    if (pulseOximeterReady && !readOximeter(heartRate, spo2, infraredRaw, redRaw)) {
        Serial.println("[SENSOR] Tiempo de espera agotado al leer el MAX30102.");
    }

    const uint16_t forceRaw = static_cast<uint16_t>(analogRead(kForcePin));
    sendTelemetry(heartRate, spo2, forceRaw, infraredRaw, redRaw);
    delay(250);
}