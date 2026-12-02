from io import BytesIO

import pytest
from PIL import Image

from app.images import ImageError, process_image, store_image
from conftest import make_jpeg


def test_large_photo_is_resized():
    r = process_image(make_jpeg(4000, 3000))
    assert max(r.width, r.height) == 1600
    assert max(Image.open(BytesIO(r.thumb)).size) <= 480
    assert Image.open(BytesIO(r.large)).format == "WEBP"


def test_small_photo_is_not_enlarged():
    r = process_image(make_jpeg(640, 480))
    assert (r.width, r.height) == (640, 480)


def test_orientation_is_applied():
    # A phone photo stored landscape with "rotate 90°" in its EXIF must come out portrait.
    r = process_image(make_jpeg(400, 300, orientation=6))
    assert (r.width, r.height) == (300, 400)


def test_metadata_removed():
    src = make_jpeg(400, 300, gps=True)
    assert Image.open(BytesIO(src)).getexif().get_ifd(0x8825)  # the input really has GPS
    r = process_image(src)
    assert not Image.open(BytesIO(r.large)).getexif()
    assert not Image.open(BytesIO(r.thumb)).getexif()


def test_not_an_image_rejected():
    with pytest.raises(ImageError):
        process_image(b"hello")


def test_heic_message():
    with pytest.raises(ImageError, match="Save the photo as JPEG"):
        process_image(b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64)


def test_unattached_image_is_not_public(client, db):
    img = store_image(db, make_jpeg(800, 600), None)
    db.commit()
    assert client.get(f"/api/public/images/{img.id}/thumb").status_code == 404


def test_image_route_serves_published_photo(client, admin_client):
    from test_activities_public import publish

    a = publish(admin_client, photos=1)
    image_id = admin_client.get(f"/api/admin/activities/{a['id']}").json()["items"][0]["image"]["id"]
    r = client.get(f"/api/public/images/{image_id}/thumb")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/webp"
    assert max(Image.open(BytesIO(r.content)).size) <= 480


def test_image_route_404(client):
    assert client.get("/api/public/images/999/large").status_code == 404
    assert client.get("/api/public/images/1/huge").status_code == 422
