FROM mcr.microsoft.com/playwright:v1.66.1-jammy

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

RUN npx playwright install chromium

ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.js"]
