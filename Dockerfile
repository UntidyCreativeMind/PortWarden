# Build the frontend
FROM node:26-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# The backend serves both the API and the built frontend
FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package*.json backend/.npmrc ./
RUN npm ci --omit=dev
COPY backend/ ./
COPY --from=frontend /app/frontend/dist /app/frontend/dist

EXPOSE 3001

CMD ["node", "server.js"]
