import type { AppContext } from "../types";
import type { InlineKeyboard } from "grammy";

type MediaKind = "menu" | "settings" | "wallet" | "exchange" | "error";

const PHOTOS: Record<MediaKind, string> = {
  menu: "https://placehold.co/720x420/172b4d/ffffff.png?text=MAIN+MENU",
  settings: "https://placehold.co/720x420/202b48/ffffff.png?text=SETTINGS",
  wallet: "https://placehold.co/720x420/153b4a/ffffff.png?text=CRYPTO+WALLET",
  exchange: "https://placehold.co/720x420/382d59/ffffff.png?text=STARS+EXCHANGE",
  error: "https://placehold.co/720x420/4a2632/ffffff.png?text=ERROR"
};

export async function sendSectionPhoto(
  ctx: AppContext,
  kind: Exclude<MediaKind, "error">,
  caption: string,
  keyboard?: InlineKeyboard
): Promise<void> {
  if (ctx.callbackQuery) {
    try {
      const message = ctx.callbackQuery.message;
      if (message && "photo" in message) {
        await ctx.editMessageCaption({
          caption: "Раздел открыт.",
          reply_markup: { inline_keyboard: [] }
        });
      } else {
        await ctx.editMessageText("Раздел открыт.", { reply_markup: { inline_keyboard: [] } });
      }
    } catch (error) {
      console.warn("Could not clear previous menu message", error);
    }
  }
  try {
    await ctx.replyWithPhoto(PHOTOS[kind], { caption, ...(keyboard ? { reply_markup: keyboard } : {}) });
  } catch (error) {
    console.error("Section image delivery failed", { kind, error });
    await ctx.reply(caption, keyboard ? { reply_markup: keyboard } : {});
  }
}

export async function replyErrorPhoto(ctx: AppContext, caption: string): Promise<void> {
  try {
    await ctx.replyWithPhoto(PHOTOS.error, { caption });
  } catch (error) {
    console.error("Error image delivery failed", error);
    await ctx.reply(caption);
  }
}
