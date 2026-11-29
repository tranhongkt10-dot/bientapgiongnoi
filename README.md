# VoiceBloom – Biên tập giọng nói miễn phí

Ứng dụng React + Vite tạo giọng đọc đơn, hội thoại hai người, nghe thử giọng, lưu lịch sử và tải tệp MP3. Giao diện chạy trên GitHub Pages; API TTS chạy trên Render.

## Thành phần
- Frontend: https://tranhongkt10-dot.github.io/bientapgiongnoi/
- Backend: Express trên Render.
- TTS: Microsoft Edge online speech endpoint qua thư viện mã nguồn mở `node-edge-tts`; không cần API key Gemini, tài khoản Google Cloud hoặc bật thanh toán.
- Giọng tiếng Việt hiện dùng: `vi-VN-HoaiMyNeural` (nữ) và `vi-VN-NamMinhNeural` (nam).
- Hồ sơ MC nhí dùng giọng nam/nữ tiếng Việt với điều chỉnh cao độ và tốc độ. Đây không phải giọng trẻ em được thu âm hoặc mô hình hóa riêng; kết quả vẫn có thể nghe như người lớn.
- Công cụ thêm thẻ biểu cảm và tạo câu ru mẫu chạy cục bộ, không gọi mô hình AI tính phí.

## Lưu ý quan trọng
Edge TTS kết nối tới dịch vụ trực tuyến không chính thức dành cho tính năng đọc của Microsoft Edge. Không có API key hay phí theo lượt gọi từ ứng dụng, nhưng Microsoft có thể thay đổi hoặc giới hạn dịch vụ; không bảo đảm hoạt động liên tục. Nội dung văn bản được gửi tới dịch vụ Microsoft để tổng hợp giọng nói. Không gửi thông tin nhạy cảm.

Render Free có thể đưa máy chủ vào trạng thái ngủ; yêu cầu đầu tiên sau thời gian không hoạt động có thể chậm. Gói Render hiện tại và giới hạn của nhà cung cấp hosting vẫn áp dụng.

## Triển khai
1. Kết nối repository `tranhongkt10-dot/bientapgiongnoi` với Render.
2. Render dùng `render.yaml`, lệnh cài đặt và khởi chạy đã khai báo trong cấu hình.
3. Kiểm tra API tại đường dẫn Render cộng `/health`.
4. Trong GitHub → Settings → Secrets and variables → Actions → Variables, đặt `VITE_API_BASE_URL` bằng URL gốc của dịch vụ Render.
5. Chờ GitHub Actions triển khai Pages thành công rồi mở URL frontend ở trên.

Không cần khai báo `GEMINI_API_KEY`, không cần Google Cloud Billing và không cần thẻ thanh toán cho chức năng TTS.

## Kiểm tra
- Tạo giọng đơn và tải MP3.
- Nghe thử từng hồ sơ giọng.
- Tạo hội thoại đúng hai nhân vật, kiểm tra chuyển giọng nam/nữ.
- Kiểm tra phát lại và tải tệp từ lịch sử.
- Thử trên máy tính và điện thoại.

## Chạy thử trên máy tính
```bash
npm install
npm run dev
```
