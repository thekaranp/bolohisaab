FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .

# Verify TypeScript and production bundle compile cleanly during image build
RUN npm run build

EXPOSE 5173

# Serve the application bound to 0.0.0.0:5173 for Docker host access
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5173"]
