#!/bin/bash
# CSDL phụ cho "prisma migrate dev" (chỉ dùng khi phát triển).
# Chỉ chạy khi volume MySQL được tạo lần đầu.
mysql -uroot -p"$MYSQL_ROOT_PASSWORD" <<SQL
CREATE DATABASE IF NOT EXISTS \`${MYSQL_DATABASE}_shadow\`;
GRANT ALL PRIVILEGES ON \`${MYSQL_DATABASE}_shadow\`.* TO '${MYSQL_USER}'@'%';
SQL
