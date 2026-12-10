# Telegram Chat Manager — Cloudflare Workers

TypeScript Telegram Business CRM на Cloudflare Workers, grammY и D1. Telegram updates забираются через scheduled polling (Cron Trigger) примерно раз в минуту; входящий webhook не используется.

## Возможности

- Telegram Business: `business_connection`, `business_message`, `edited_business_message`, `deleted_business_messages`.
- D1: подключения, история сообщений, изолированные настройки и шаблоны каждого пользователя, приглашения, состояние админ-панели, дедупликация обновлений и лиды.
- Сохранение истории Business-чатов, уведомления об изменённых/удалённых сообщениях.
- Команды владельца в бизнес-чате: `/lead`, `!оплата` или `/info`.
- Автоматические ответы отключены.
- Персональная панель: `/start`, `/settings`.
- Управление доступом: `/invite TELEGRAM_ID`, `/users`, `/revoke TELEGRAM_ID`.

## Важно о режиме без webhook

Cloudflare Worker не поддерживает постоянно работающий процесс long polling. Поэтому проект использует Cron Trigger: раз в минуту Worker вызывает Telegram `getUpdates`, обрабатывает накопившиеся обновления и хранит последний обработанный update_id в D1. Из-за этого ответы могут приходить с задержкой примерно до минуты (иногда дольше при очереди или сбое). Это не непрерывный long polling.

## 1. Telegram Bot

1. Создай бота через [@BotFather](https://t.me/BotFather) командой `/newbot`.
2. Включи Business Mode в Bot Settings → Business Mode, если доступно.
3. В Telegram открой Settings → Telegram Business → Chatbots, выбери бота и выдай необходимые права.
4. Сохрани токен бота в Cloudflare Secret `BOT_TOKEN`. Не публикуй токен в Git.

## 2. Секреты Cloudflare

В Cloudflare Dashboard → Workers & Pages → `telegram-chat-manager-bot` → Settings → Variables and Secrets добавь как Secret:

- `BOT_TOKEN`
- `ADMIN_ID`



## 3. База данных и деплой

D1 binding должен называться `DB` и указывать на базу `telegram-chat-manager`. Применить схему:

```bash
npm install
npm run db:remote
npm run typecheck
npx wrangler deploy
```

GitHub Actions workflow также выполняет typecheck, применяет schema.sql и деплоит Worker при push в main.

В `wrangler.toml` включён Cron Trigger `* * * * *`. После деплоя Cloudflare запускает scheduled handler каждую минуту. При первом запуске handler удалит webhook Telegram (если он был настроен), не удаляя ожидающие обновления, затем начнёт получать их через polling.

## 4. Проверка

Открой:

```
https://telegram-chat-manager-bot.grisenkoa074.workers.dev/health
```

Ожидаемый ответ:

```json
{"ok":true,"service":"telegram-chat-manager","mode":"scheduled-polling"}
```

Cron запускается не мгновенно после деплоя. Проверь Workers → Triggers → Cron Triggers и логи Worker после ближайшего минутного запуска.

## 5. Использование

В личном чате с ботом отправь `/start` или `/settings`. Для бизнес-чатов подключи бота через Telegram Settings → Telegram Business → Chatbots.

## Эксплуатационные ограничения

- Не запускай старый Python polling bot одновременно с этим Worker: оба процесса будут конкурировать за `getUpdates`.
- Cron polling даёт задержку до минуты и не заменяет непрерывный серверный long polling для сценариев с минимальной задержкой.
- При обработке обновлений используется D1 таблица `webhook_updates` для дедупликации и восстановления offset.
- Для production добавь rate limiting, мониторинг логов, D1 backups и версионируемые migrations. Проведи отдельный аудит multi-tenant isolation перед использованием с реальными клиентскими данными.
