# Telegram Chat Manager — Cloudflare Workers

Новая TypeScript-реализация Telegram Business AI CRM. Существующий Python-бот и его файлы сохранены: Cloudflare Worker запускается из `src/index.ts`, Python-файлы не затрагиваются.

## Возможности

- Telegram Business webhook: `business_connection`, `business_message`, `edited_business_message`, `deleted_business_messages`.
- D1: подключения, история сообщений, пауза ИИ по чату, изолированные настройки и шаблоны каждого пользователя, приглашения, состояние админ-панели, дедупликация webhook и лиды.
- grammY для Telegram Bot API; без long polling.
- OpenAI-compatible Chat Completions через обычный `fetch`.
- Фоновая генерация ответов через Cloudflare `executionCtx.waitUntil()`.
- Часы работы и IANA timezone через встроенный `Intl.DateTimeFormat`.
- Команды владельца в бизнес-чате: `/stop_ai`, `/start_ai`, `/lead`, `!оплата` или `/info`.
- Персональная панель в личном чате с ботом: `/start`, `/settings` для владельца и приглашённых пользователей.\n- Управление доступом владельцем: `/invite TELEGRAM_ID`, `/users`, `/revoke TELEGRAM_ID`.

## Структура

```text
.
├── src/
│   ├── index.ts
│   ├── types.ts
│   ├── handlers/
│   │   ├── admin.ts
│   │   └── business.ts
│   ├── services/
│   │   ├── ai.ts
│   │   └── schedule.ts
│   └── db/
│       └── queries.ts
├── schema.sql
├── wrangler.toml
├── package.json
├── tsconfig.json
├── .dev.vars.example
└── README.md
```

Старые `main.py`, `database.py`, `config.py`, `handlers/*.py` и `utils/` оставлены на месте для обратной совместимости.

## 1. Создать Telegram-бота и включить Business

1. Создай бота через [@BotFather](https://t.me/BotFather) командой `/newbot`.
2. В настройках бота открой **Bot Settings → Business Mode** и включи Business Mode, если этот пункт доступен для бота.
3. В Telegram открой **Settings → Telegram Business → Chatbots** (название раздела может отличаться в зависимости от клиента/версии).
4. Выбери своего бота, укажи чаты, которыми ему разрешено управлять, и выдай необходимые права. Для этого проекта нужны права на получение сообщений и отправку ответов; для удаления команд владельца дополнительно требуется право удаления сообщений.
5. Скопируй Telegram Bot Token. Не публикуй его в Git.

Telegram Business подключается пользователем к боту. Сам Worker не может включить Business Mode или выдать права за пользователя.

## 2. Создать Cloudflare D1

Установи Node.js LTS и выполни в корне репозитория:

```bash
npm install
npx wrangler login
npx wrangler d1 create telegram-chat-manager
```

Wrangler выведет `database_id`. Вставь его вместо `REPLACE_WITH_D1_DATABASE_ID` в `wrangler.toml`.

Применить схему локально:

```bash
npm run db:local
```

Применить схему к production D1:

```bash
npm run db:remote
```

Если создаёшь новую базу, выполни SQL один раз. При дальнейших изменениях схемы используй версионируемые D1 migrations, а не повторное применение изменяющегося полного schema-файла поверх production.

## 3. Секреты и переменные

Скопируй пример для локальной разработки:

```bash
cp .dev.vars.example .dev.vars
```

Заполни значения в `.dev.vars`. Файл игнорируется Git.

Для production задай секреты:

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put ADMIN_ID
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put WEBHOOK_SECRET
```

`WEBHOOK_SECRET` — случайная строка из допустимых Telegram символов A-Z, a-z, 0-9, _ и - (например, `openssl rand -hex 32`). `ADMIN_ID` — числовой Telegram user ID владельца. Для OpenRouter укажи `OPENAI_BASE_URL=https://openrouter.ai/api` и подходящий `OPENAI_MODEL` в vars в Cloudflare/Wrangler. Для OpenAI используй `https://api.openai.com`.

В `wrangler.toml` или Cloudflare Worker Variables установи:
- `OPENAI_BASE_URL`
- `OPENAI_MODEL`
- `PUBLIC_URL` — публичный HTTPS URL Worker, например `https://telegram-chat-manager.<subdomain>.workers.dev`.
- Опционально `LEADS_CHAT_ID`, если хочешь задать группу лидов через переменную окружения. Значение из меню /settings в D1 имеет приоритет.

Не добавляй настоящие токены в `wrangler.toml`, `.dev.vars.example` или GitHub.

## 4. Локальный запуск и деплой

```bash
npm run typecheck
npm run dev
```

Для публикации:

```bash
npm run deploy
```

После деплоя установи webhook одним запросом:

```bash
curl -X POST \
  -H "Authorization: Bearer YOUR_WEBHOOK_SECRET" \
  https://YOUR_WORKER_URL/setWebhook
```

Ответ должен содержать `{"ok":true,...}`. Проверка доступности:

```bash
curl https://YOUR_WORKER_URL/health
```

Эндпоинт `/setWebhook` защищён заголовком Authorization. Сам webhook проверяет Telegram-заголовок `X-Telegram-Bot-Api-Secret-Token`.

## 5. Автодеплой из GitHub

1. Открой Cloudflare Dashboard → **Workers & Pages** → **Create** → **Connect to Git** (или Workers Builds).
2. Подключи GitHub и выбери `grisenkoa074-commits/telegram-chat-manager`, ветку `main`.
3. Укажи корень проекта `/`.
4. Build command: `npm install && npm run typecheck`.
5. Deploy command: `npx wrangler deploy`.
6. Добавь D1 binding с переменным именем **DB** и выбери созданную базу.
7. Добавь секреты `BOT_TOKEN`, `ADMIN_ID`, `OPENAI_API_KEY`, `WEBHOOK_SECRET` в настройках Worker/Build environment. Добавь обычные переменные `OPENAI_BASE_URL`, `OPENAI_MODEL`, `PUBLIC_URL`.
8. После первого успешного деплоя один раз вызови защищённый `/setWebhook`.

После этого push в подключённую ветку будет запускать автоматическую сборку и деплой. Если Cloudflare Build environment не наследует Worker secrets, добавь секреты и в настройки окружения сборки согласно интерфейсу Cloudflare.

## 6. Использование

### В личном чате с ботом

- `/start` или `/settings` — открыть панель.
- Переключатель ИИ включает/выключает автоответы глобально.
- Системный промпт задаёт роль и правила ответов.
- Рабочие часы вводятся как `09:00-19:00`.
- Часовой пояс — IANA, например `Europe/Berlin`.
- Вне рабочего времени можно выбрать автоответ или работу ИИ.
- Шаблон: нажми «Добавить шаблон», отправь `!оплата`, затем отправь текст или фото/документ с подписью.
- Удаление шаблона: `/template_delete !оплата`.
- ID группы менеджеров вводится в настройках. Бот должен быть добавлен в группу и иметь право отправлять сообщения.

### В бизнес-чате с клиентом

- `/stop_ai` — пауза ИИ для текущего чата.
- `/start_ai` — возобновить ИИ.
- `/lead` — вручную отправить карточку лида.
- `!оплата` или `/info` — отправить сохранённый шаблон.
- Обычный ответ владельца автоматически ставит ИИ на паузу.

При автоматическом обнаружении готовности к заказу/контактов LLM возвращает JSON-поля `is_lead` и `lead_summary`, после чего карточка отправляется в группу лидов.

## 7. Важные ограничения и эксплуатация

- **Не запускай старый `python main.py` с тем же BOT_TOKEN одновременно с Worker.** Старый aiogram-код выполняет `delete_webhook` и включает polling, тем самым отключая webhook Worker. Python-реализация сохранена в репозитории, но это отдельный режим запуска.
- Worker подтверждает webhook после синхронного сохранения входящего сообщения и постановки AI-задачи в `waitUntil()`. Дедупликация по `update_id` защищает от повторной обработки.
- При сбое синхронной обработки запись дедупликации удаляется, чтобы Telegram мог повторить доставку. Ошибки фонового AI-ответа логируются и отправляются владельцу.
- D1 хранит текст/подписи и file_id медиа. В текущем AI-контексте медиа передаётся как маркер `[медиа-сообщение]`; OCR/vision и скачивание файлов не включены.
- Уведомления об удалении возможны только для сообщений, которые бот ранее сохранил. Telegram присылает список ID удалённых сообщений, а не исходный текст.
- Удаление команды владельца зависит от Business Bot Rights и может завершиться ошибкой — тогда команда останется в чате, но шаблон всё равно будет отправлен.
- Один экземпляр Worker обслуживает нескольких приглашённых пользователей. `ADMIN_ID` остаётся владельцем сервиса и единственным пользователем, который может приглашать и отзывать доступ. У каждого пользователя отдельные настройки и шаблоны; подключения, переписки, паузы ИИ и лиды связаны с его собственным Business connection.\n- Отзыв приглашения блокирует дальнейшую обработку Business updates этого пользователя. Уже сохранённые данные в D1 автоматически не удаляются; при необходимости их следует удалить отдельной процедурой.
- Для production добавь rate limiting, мониторинг логов, D1 backups и версионируемые migrations. Не используй данные клиентов в системном промпте без учёта своей политики приватности.

## Ссылки

- [Telegram Bot API](https://core.telegram.org/bots/api)
- [Telegram Business для ботов](https://core.telegram.org/bots/features#bots-for-business)
- [grammY](https://grammy.dev/)
- [grammY на Cloudflare Workers](https://grammy.dev/hosting/cloudflare-workers)
- [Cloudflare D1](https://developers.cloudflare.com/d1/)
- [Wrangler](https://developers.cloudflare.com/workers/wrangler/)
