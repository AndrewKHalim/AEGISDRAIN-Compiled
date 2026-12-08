FROM python:3.12-slim

WORKDIR /app

COPY requirements-infer.txt .
RUN pip install --no-cache-dir -r requirements-infer.txt

COPY aegis_cv ./aegis_cv

EXPOSE 8100
CMD ["uvicorn", "aegis_cv.service:app", "--host", "0.0.0.0", "--port", "8100"]
