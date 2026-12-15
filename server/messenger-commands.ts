import type {
  ChatRequest,
  InboundUpdate,
  MessengerAdapter,
  MessengerBot,
  MessengerName,
} from "@ykurilov/agent-chat-messengers";

/**
 * Команды сброса диалога. В мессенджерах это алиасы штатной команды SDK «/new»:
 * она начинает новый пустой чат, а старый остаётся в истории.
 * Кириллица в разборе команд SDK не поддерживается, поэтому алиас переводится до разбора.
 */
const RESET_COMMAND = /^\/(?:сброс|reset)(?:@[A-Za-z0-9_]+)?$/iu;

/**
 * Фразы для мессенджеров: понятное подтверждение сброса и справка без /new и /chats,
 * чтобы не рекламировать служебные команды обычным клиентам.
 */
export const dialogResetTexts = {
  newChat: "Диалог сброшен. Начинаем заново.",
  helpMany: "Задайте вопрос сообщением. /stop — остановить ответ.",
} as const;

function resetAlias(update: InboundUpdate): InboundUpdate {
  if ((update.kind === "text" || update.kind === "command") && RESET_COMMAND.test((update.text ?? "").trim())) {
    return { ...update, kind: "command", text: "/new" };
  }
  return update;
}

/**
 * Бот с алиасами сброса диалога. Штатные команды SDK /new и /chats остаются
 * рабочими, но не показываются в меню команд: сброс — ручная команда для проверки.
 * Опрос и вебхук перехватываются одинаково, поэтому работает любой режим приёма.
 */
export function withDialogResetCommand<T extends MessengerBot>(bot: T): T {
  const original = bot.adapter;
  const adapter: MessengerAdapter = {
    ...original,
    async readWebhook(request) {
      const read = await original.readWebhook(request);
      return { response: read.response, updates: read.updates.map(resetAlias) };
    },
    poll(signal) {
      const source = original.poll(signal);
      return (async function* () {
        for await (const update of source) yield resetAlias(update);
      })();
    },
    async setCommands(commands, scope) {
      const visible =
        scope === "private"
          ? commands.filter((item) => item.command !== "new" && item.command !== "chats")
          : commands;
      await original.setCommands(visible, scope);
    },
  };
  return { ...bot, adapter };
}

/**
 * Открытие чата для разговора в мессенджере. При сбросе («/new» и его алиасах)
 * дополнительно очищается долгая память человека: агент не помнит прошлые проверки
 * и ведёт себя так, будто разговор только начался. Ошибка очистки памяти не мешает
 * открыть новый чат — она уходит в журнал.
 */
export function conversationOpener(
  agentId: string,
  messenger: MessengerName,
  service: { createChat(userId: string, options: { origin: MessengerName }): Promise<{ id: string }> },
  clearMemory: (agentId: string, userId: string) => Promise<unknown>,
): (request: ChatRequest) => Promise<{ chatId: string }> {
  return async ({ userId, reason }) => {
    if (reason === "new") {
      try {
        await clearMemory(agentId, userId);
      } catch (error) {
        console.error(`[${messenger} ${agentId}] не удалось очистить память при сбросе диалога`, error);
      }
    }
    const chat = await service.createChat(userId, { origin: messenger });
    return { chatId: chat.id };
  };
}
