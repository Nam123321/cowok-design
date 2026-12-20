// @story 04.1, 04.4, 06.4, 18.2
// @implements Thin Strangler-Fig facade preserving agent-chat-actions exports
export {
  composePromptWithAttachments,
  extractBotFleetReplyText,
  extractSourceCommentId,
  formatBotFleetErrorMessage,
  sanitizeBotFleetSessionId,
} from "./agent-chat-prompt";
export {
  sendSdiCompile,
  sendStandaloneBotFleetTurn,
  type SendSdiCompileParams,
  type SendStandaloneBotFleetParams,
} from "./agent-chat-sdi-dispatch";
export {
  forkConversationFromMessage,
  selectSdiClarificationVariant,
} from "./agent-chat-branching";
