from fastapi.testclient import TestClient

from app import create_app


TOKEN = "test-token-with-more-than-thirty-two-characters"
SAMPLE = {
    "device_id": "esp32s3-n16r8-01",
    "heart_rate_bpm": 72,
    "spo2_percent": 98,
    "force_raw": 1234,
    "infrared_raw": 91000,
    "red_raw": 82000,
}


def make_client(tmp_path):
    app = create_app(database_path=tmp_path / "test.sqlite3", api_token=TOKEN)
    return TestClient(app)


def test_telemetry_is_saved_and_returned_in_latest_and_history(tmp_path):
    with make_client(tmp_path) as client:
        headers = {"Authorization": f"Bearer {TOKEN}"}
        response = client.post("/api/v1/telemetry", json=SAMPLE, headers=headers)

        assert response.status_code == 201
        assert response.json()["device_id"] == SAMPLE["device_id"]
        assert client.get("/api/v1/telemetry/latest", headers=headers).json()["force_raw"] == 1234
        history = client.get("/api/v1/telemetry/history?limit=10", headers=headers)
        assert history.status_code == 200
        assert len(history.json()) == 1
        assert history.json()[0]["spo2_percent"] == 98


def test_telemetry_endpoints_reject_missing_or_wrong_token(tmp_path):
    with make_client(tmp_path) as client:
        assert client.get("/api/v1/telemetry/latest").status_code == 401
        response = client.post(
            "/api/v1/telemetry",
            json=SAMPLE,
            headers={"Authorization": "Bearer incorrect-token"},
        )
        assert response.status_code == 401


def test_invalid_sensor_values_are_rejected(tmp_path):
    with make_client(tmp_path) as client:
        invalid_sample = {**SAMPLE, "force_raw": 4096}
        response = client.post(
            "/api/v1/telemetry",
            json=invalid_sample,
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        assert response.status_code == 422


def test_latest_returns_not_found_before_first_sample(tmp_path):
    with make_client(tmp_path) as client:
        response = client.get(
            "/api/v1/telemetry/latest",
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        assert response.status_code == 404


def test_web_dashboard_is_served_with_separate_assets(tmp_path):
    with make_client(tmp_path) as client:
        page = client.get("/")
        stylesheet = client.get("/styles.css")
        script = client.get("/app.js")

        assert page.status_code == 200
        assert 'href="/styles.css"' in page.text
        assert 'src="/app.js"' in page.text
        assert stylesheet.status_code == 200
        assert "--color-ink" in stylesheet.text
        assert script.status_code == 200
        assert "/api/v1/telemetry/latest" in script.text