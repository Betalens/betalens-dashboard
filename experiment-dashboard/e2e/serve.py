"""Serve this checkout's built UI over an isolated core archive API."""
from pathlib import Path
from betalens.experiments.web_routes import ViewerFiles
import uvicorn
from betalens.experiments.api import create_app

root = Path(__file__).resolve().parents[2]
app = create_app(root / "outputs/experiments-e2e")
app.router.routes[:] = [route for route in app.router.routes if getattr(route, "name", None) != "viewer"]
app.mount("/", ViewerFiles(directory=root / "dist/experiment-viewer", html=True), name="viewer")
if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8021)
