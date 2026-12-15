FROM golang:1.27.5 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /gateway .

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /gateway /gateway
USER 65532:65532
ENV GATEWAY_LISTEN=0.0.0.0:8081
EXPOSE 8081
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=4 CMD ["/gateway", "healthcheck"]
ENTRYPOINT ["/gateway"]
