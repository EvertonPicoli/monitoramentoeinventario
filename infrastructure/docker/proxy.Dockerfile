FROM nginx:1.27-alpine
COPY infrastructure/reverse-proxy/nginx.conf /etc/nginx/nginx.conf
