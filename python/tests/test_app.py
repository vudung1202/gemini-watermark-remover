from streamlit.testing.v1 import AppTest


def test_app_loads_with_button_disabled_until_upload():
    at = AppTest.from_file("../app.py").run(timeout=30)
    assert not at.exception
    assert at.title[0].value == "Xoá watermark"
    assert at.button(key="create").disabled
