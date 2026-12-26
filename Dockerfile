FROM python:3.12-slim
WORKDIR /srv/payment-service
COPY pyproject.toml ./
RUN pip install --no-cache-dir .
COPY app ./app
COPY main.py ./main.py
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
