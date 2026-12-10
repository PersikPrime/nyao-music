# Spotify (go-librespot): эксперимент на ПК

Установи [go-librespot 0.9.1](https://github.com/devgianlu/go-librespot/releases/tag/v0.9.1)
отдельно. Создай `config.yml` в отдельной папке и запусти go-librespot с
`-config_dir ПУТЬ_К_ПАПКЕ`. Войди через ссылку, которую покажет сам go-librespot.
Используй ту же учётную запись Spotify, что и в обычной привязке Nyao.

```yaml
device_name: Nyao go-librespot
disable_autoplay: true
zeroconf_enabled: false
credentials:
  type: interactive
server:
  enabled: true
  address: 127.0.0.1
  port: 3678
```

API не предназначен для доступа из сети. Оставь адрес `127.0.0.1` и не открывай
порт наружу. Пока тестируешь, не управляй этим же устройством из другого приложения.

В Nyao nightly: **Разработчик → Флаги → Spotify (go-librespot)**, затем
**Настройки → Сервисы → Spotify (go-librespot) → Использовать go-librespot**.
Включи трек Spotify. Nyao использует обычную привязку для поиска и библиотеки
и отправляет локальному плееру по одному треку, сохраняя общую очередь у себя.
Кнопка «Вернуться к обычному Spotify» отключает этот режим.

Nyao не устанавливает go-librespot и не читает его токены, файлы сессии или журнал.
