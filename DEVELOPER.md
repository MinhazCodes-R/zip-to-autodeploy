Docker run command

docker run -d \     
  --name virus-deploy-service \
  --env-file .env \
  -p 3000:3000 \
drag-and-deploy:latest