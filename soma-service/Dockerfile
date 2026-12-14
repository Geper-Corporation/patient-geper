# SOMA's speech service for the patient portal. Build from the repository root: docker build -f soma-service/Dockerfile .
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY soma-service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --no-create-home soma
COPY soma-service/soma ./soma
USER 10001
EXPOSE 8000
CMD ["python", "-I", "-m", "uvicorn", "soma.app:from_environment", "--factory", "--host", "0.0.0.0", "--port", "8000", "--app-dir", "/srv"]
