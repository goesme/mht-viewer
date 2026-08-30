# MHT Viewer

브라우저에서 바로 `.mht` / `.mhtml` 파일을 열어보는 정적 웹사이트예요.
서버 없이 완전히 클라이언트 사이드에서 동작하니까 GitHub Pages, Cloudflare Pages, Netlify 어디에나 그대로 올릴 수 있어요.

## ✨ 기능

- **드래그 & 드롭** 또는 파일 선택으로 로컬 MHT 파일 열기
- **MIME multipart 파싱** — quoted-printable, base64, 7bit/8bit/binary 다 지원
- **RFC 2047 헤더 디코딩** — `=?utf-8?Q?...?=` 형태의 인코딩된 제목도 정상 표시
- **charset 자동 감지** — UTF-8, GBK, EUC-KR 등 (`TextDecoder`가 지원하는 인코딩)
- **cid: / Content-Location 참조 해결** — 번들된 이미지·CSS를 blob URL로 연결
- **본문 텍스트만 추출** 모드
- **HTML로 저장** — 렌더링된 결과를 단일 HTML 파일로 내려받기
- **사이트로 데이터 안 나감** — 파일은 브라우저 안에서만 처리돼요
- **샌드박스 iframe** — MHT 안의 스크립트는 실행되지 않아요

## 🚀 GitHub Pages 배포

1. **새 저장소 만들기** (예: `mht-viewer`)
2. 이 폴더의 파일들을 저장소 루트에 그대로 넣기:
   ```
   index.html
   style.css
   mht-parser.js
   app.js
   README.md
   ```
3. Push:
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git branch -M main
   git remote add origin https://github.com/사용자명/mht-viewer.git
   git push -u origin main
   ```
4. GitHub 저장소 → **Settings → Pages** → Source를 `Deploy from a branch`, Branch는 `main` / `/ (root)`로 설정
5. 몇 초 뒤 `https://사용자명.github.io/mht-viewer/` 에서 접속 가능해요

빌드 과정 없어요. 순수 HTML/CSS/JS라 그냥 올리면 끝!

## 🛠 로컬에서 테스트

파일 프로토콜(`file://`)에서도 대부분 동작하지만, 브라우저 보안 정책 때문에 간단히 로컬 서버 띄우는 걸 권장해요:

```bash
# Python 3
python3 -m http.server 8000

# Node
npx serve .
```

그 다음 `http://localhost:8000` 열기.

## 📂 파일 구조

```
mht-viewer/
├── index.html       메인 페이지 (드롭존 + 뷰어)
├── style.css        스타일
├── mht-parser.js    MHT/MHTML 파서 — MIME 파싱, 디코딩, 리소스 해결
├── app.js           UI 로직 — 파일 처리, 드래그/드롭, 툴바
└── README.md
```

## ⚠️ 한계

- MHT 안에 삽입된 폰트가 없거나 웹폰트가 CDN에 있는 경우, 해당 폰트는 원격에서 로드되면서 스타일이 살짝 달라 보일 수 있어요.
- 아주 오래된 IE 저장 MHT는 헤더 인코딩이 특이해서 일부 리소스가 매칭 안 될 수 있어요.
- 파일이 아주 크면 (수십 MB) 파싱에 시간이 걸릴 수 있어요.

## 📝 라이선스

MIT
