FROM node:20-alpine

# Install git (required for deployment operations)
RUN apk add --no-cache git

# Create app directory
WORKDIR /app

# Install dependencies early to use Docker cache
COPY package.json package-lock.json* ./
RUN npm install

# Copy rest of the project
COPY . .

EXPOSE 3000

# Next.js dev mode
CMD ["npm", "run", "dev"]
