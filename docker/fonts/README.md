# Font cho việc chuyển PDF/A

Chép vào thư mục này các file font cần dùng (`.ttf`, `.otf`); Dockerfile của API cài chúng vào image.
Văn bản hành chính dùng Times New Roman: `times.ttf`, `timesbd.ttf`, `timesi.ttf`, `timesbi.ttf`
(lấy từ `C:\Windows\Fonts`).

Font có bản quyền của Microsoft nên **không commit** (đã chặn trong `.gitignore`). Thiếu font thì
LibreOffice dùng Liberation Serif thay thế: cùng độ rộng chữ nhưng nét chữ khác.
