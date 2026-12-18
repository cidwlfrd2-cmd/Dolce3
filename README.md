# DolceVita Order Bot

A Discord bot for submitting orders, showing a public queue, and letting staff manage and complete orders.

## Setup

1. Install Node.js 20 or newer, then run `npm install`.
2. Create a Discord application and bot in the Discord Developer Portal. Enable the `bot` and `applications.commands` scopes and the privileged **Message Content Intent**.
3. Copy `.env.example` to `.env` and fill in the bot token and application client ID.
4. Run `npm run deploy`, invite the bot to your server, and run `npm start`.
5. An administrator runs `/setup channel:#orders`. Optionally configure a staff role; without one, staff actions require the `Manage Messages` permission.

## Commands

- `/order` and `/vouch` can be used in any server text channel. They use the configured public destination when available and otherwise post in the channel where they were invoked.
- `/order` submits an order to the public queue.
- `/queue` posts the latest order confirmation.
- `/claim` claims the oldest waiting order.
- `/payment` sends payment options.
- `/vouch` posts a public vouch.
- `/giveaway` manages giveaways.
- `/stickymessage` manages sticky messages.
- `/message`, `/openshop`, `/dmsuser`, and `/dmsorder` provide staff posting tools.

Run `npm test` to execute the test suite.
