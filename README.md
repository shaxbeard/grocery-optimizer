# Grocery Manager

Track groceries, store prices, inventory and shopping lists.

Find your username and **Sign out** above **Inventory** and **Shopping Lists** in the left sidebar. On narrow screens, the sidebar moves above the content and the inventory table scrolls horizontally.

Type any part of an item name in **Search items** to filter the inventory alongside the category and weekly filters.
Use **Price type filter** beside **Weekly purchases** to show sale prices, regular prices, or all prices. It matches each row's best price; items without prices appear only under **All prices**.
The **Fridge** category replaces **Dairy**; existing items move automatically.

Set an optional package size in grams, millilitres, litres, or item count. The app uses that size for all of the item's store prices and shows the cost per 100 g, per 100 mL, or per item.
Click **Add new item** to reveal the entry fields. You can also enter its first package price. A store is required only if you enter a price.
Use **Deal Checker** beside it for a live price per 100 g, per 100 mL, or per item: enter a price, choose g, kg, mL, L, or count, and enter the quantity. This calculator does not save to inventory.
Use **Edit** on an inventory row to update item details or manage store prices. **Save item** and **Save price** save their respective changes separately.
Choose **Regular price** or **Sale price** when adding a price. In **Edit**, change an existing store's price type directly using its dropdown. Inventory rows label the best price; existing prices default to regular.
Type prices directly into the **Costco** column on any inventory row. The text saves when you leave the field and does not affect **Best price**.
In an item's **Edit** section, check **Stock Up if On Sale?**, enter a positive **Max Buy**, and click **Save item**. Uncheck and save to clear the limit and leave the item off future stock-up lists. Inventory numbers in the table still save when you leave the field or press Enter. List generation waits for pending inventory saves.
Check **Weekly Purchase?** in the same editor and click **Save item** to include the item in the **Weekly purchases** filter.

In **Shopping Lists**, **Generate from inventory** saves and displays two lists together, with **Needed Now** (`Need − Have`) above **Stock Up if On Sale** (`Max Buy − Have`). Only positive quantities are included, and an item can appear in both. **Stock Up if On Sale** uses current inventory, not purchases planned in **Needed Now**. **Delete list** removes only that card's saved list.

**Current Prices** compares prices across six stores in Toronto. Set `SERPER_API_KEY` in the root `.env` and restart the server. **Refresh this week's prices** runs manually and sends each item name to Serper (one search per item). The latest successful lookup time appears next to the button in Toronto time. Listings may not match local branch prices. Results are saved separately from manual prices; cells without a price show a dash (`-`). If an item's lookup fails, the refresh continues and that item keeps its previous results. Only configure a paid key for deployments with trusted users.

Use the pencil icon on any cell to enter a weekly price or sale. Manual prices take priority over Google Shopping, survive refreshes, and expire at midnight Wednesday night (start of Thursday, Toronto time). **Clear override** restores the latest fetched price immediately where available. Metro and FreshCo are manual-only and show no price when an override expires.

Use the category filters to narrow the Current Prices table. Refreshing prices still checks all items.

Fetched prices show the listing's package size when available. Click a fetched price to open its product listing and confirm the size. Manual prices and listings without a link are shown as plain text. Refresh previously fetched prices to pick up links.

```
npm install
npm start          # builds the client and serves everything at http://localhost:3001
npm run dev        # server on 3001, Vite dev server with proxy on 5173
npm test           # unit tests
npm run test:e2e   # Playwright (run `npx playwright install chromium` once)
```

Data is stored in `grocery.db` at the project root, regardless of the server's working directory. Override with `DB_PATH` (relative paths use the working directory), port with `PORT`. See `PLAN.md`.

### Transfer existing groceries

Keep a SQLite backup, then create your account in the app. From the project root, run `npm run claim-legacy -- YOUR_USERNAME` and refresh. Use the same database as the running app (use an absolute `DB_PATH` if overriding it). The local command transfers only unassigned inventory, prices, and shopping lists. New accounts start empty; signing up never claims existing data.

The app listens on loopback for local use. For remote use, put the built app behind a local HTTPS reverse proxy that overwrites `X-Forwarded-Proto` and start with `HTTPS_PROXY_MODE=1`. Do not expose the development server.
