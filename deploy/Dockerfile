FROM node:22-alpine
WORKDIR /app
COPY backend ./backend
COPY web ./web
COPY docs ./docs
COPY supabase ./supabase
COPY scripts ./scripts
ENV PORT=4173
ENV TRIMGO_ENV=production
EXPOSE 4173
CMD ["node", "scripts/preview-server.js"]
