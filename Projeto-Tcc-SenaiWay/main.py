import sys
from pathlib import Path

backend_path = Path(__file__).resolve().parent / "senai-mapa-backend"
sys.path.insert(0, str(backend_path))

from app.main import app
