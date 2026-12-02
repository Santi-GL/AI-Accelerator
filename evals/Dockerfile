FROM python:3.12-slim
WORKDIR /evals
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
ENV DEEPEVAL_TELEMETRY_OPT_OUT=YES DEEPEVAL_RESULTS_FOLDER=/evals/results
ENTRYPOINT ["pytest", "-v", "-s", "-p", "no:cacheprovider"]
