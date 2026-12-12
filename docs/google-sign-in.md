# Google: вход в существующий аккаунт Nyao

1. В Google Cloud создай OAuth client ID типа **Web application**.
   Authorized redirect URI:
   `https://api.music.withnyao.app/auth/google/callback`.
   Если проект Google в режиме Testing, добавь аккаунты для проверки в Test users.
2. В GitHub → Settings → Secrets and variables → Actions добавь:
   - **Variables:** `NYAO_GOOGLE_CLIENT_ID`.
   - **Secrets:** `NYAO_GOOGLE_CLIENT_SECRET`.
   Секрет не вставляй в чат, код или настройки клиента.
3. Запусти **Server deploy** для ветки `nightly`. После успешного деплоя
   `GET https://api.music.withnyao.app/auth/providers` вернёт `{"google":true}`.
   Без обеих настроек кнопки Google скрыты.

На первом устройстве: **Аккаунт Nyao → Способы входа → Google → Привязать**.
Подтверди аккаунт в браузере, затем вернись в приложение. На втором устройстве
выбери **Аккаунт Nyao → Войти через Google** и проверь профиль и историю.

Google пока не создаёт новые профили: сначала зарегистрируйся через Telegram.
Telegram остаётся способом восстановления. Отвязка Google запрещает новые
входы через него; уже открытые сессии управляются в разделе «Устройства».
