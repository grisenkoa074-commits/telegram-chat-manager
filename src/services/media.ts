import type { AppContext } from "../types";
import type { InlineKeyboard } from "grammy";

type MediaKind = "menu" | "settings" | "wallet" | "exchange" | "error";

// SVG source artwork is stored in this repository. wsrv.nl converts it to JPEG,
// which Telegram can reliably fetch as a photo from a public URL.
const REPOSITORY_MEDIA = "https://raw.githubusercontent.com/grisenkoa074-commits/telegram-chat-manager/main/assets/";
const PHOTOS: Record<MediaKind, string> = {
  menu: "https://wsrv.nl/?url=" + encodeURIComponent(REPOSITORY_MEDIA + "menu.svg") + "&output=jpg&w=960&h=540&fit=cover",
  settings: "https://wsrv.nl/?url=" + encodeURIComponent(REPOSITORY_MEDIA + "settings.svg") + "&output=jpg&w=960&h=540&fit=cover",
  wallet: "https://wsrv.nl/?url=" + encodeURIComponent(REPOSITORY_MEDIA + "wallet.svg") + "&output=jpg&w=960&h=540&fit=cover",
  exchange: "https://wsrv.nl/?url=" + encodeURIComponent(REPOSITORY_MEDIA + "exchange.svg") + "&output=jpg&w=960&h=540&fit=cover",
  error: "https://wsrv.nl/?url=" + encodeURIComponent(REPOSITORY_MEDIA + "error.svg") + "&output=jpg&w=960&h=540&fit=cover"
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
    await ctx.replyWithPhoto(PHOTOS[kind], {
      caption,
      ...(keyboard ? { reply_markup: keyboard } : {})
    });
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
