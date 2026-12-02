# One image for the whole site: the React website is built first, then served by FastAPI.
# Used by Railway (see railway.json); works on any host that runs Docker images.

# ---- 1. Build the website (React) ----------------------------------------------------------
FROM node:20-slim AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# The build collects admin texts from the backend too (scripts/extract-admin-strings.mjs).
COPY backend/app /app/backend/app
RUN npm run build

# ---- 2. Run the API (FastAPI), which also serves the built website -------------------------
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install -r requirements.txt
COPY backend/ ./
COPY --from=web /app/frontend/dist /app/frontend/dist

# Railway (and most hosts) give the port in $PORT. On every start: create missing tables and the
# first admin (app.seed only fills an empty database), then start the server.
CMD ["sh", "-c", "python -m app.seed && exec python -m uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
