// Turn a panel action into the answers an agent reads. Pure JavaScript with no imports
// from Herdr, so the herdr-huddle CLI and the mod share one implementation.
// Author: Jota Furtado. MIT license.

/**
 * @typedef {object} QuestionOption
 * @property {string} label
 * @property {string} [description]
 */

/**
 * One question of a quick card or of Claude Code's AskUserQuestion.
 * An empty options list is a free-text question.
 * @typedef {object} Question
 * @property {string} question
 * @property {string} [header]
 * @property {boolean} [multiSelect]
 * @property {QuestionOption[]} options
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value @returns {value is string} */
const isString = (value) => typeof value === "string";

/**
 * The trimmed string at key in value, or an empty string.
 * @param {unknown} value @param {string} key
 * @returns {string}
 */
const textAt = (value, key) => (isObject(value) && isString(value[key]) ? value[key].trim() : "");

/**
 * An answer with the user's comment after it, or the comment alone when no option was chosen.
 * @param {string} answer @param {string} comment
 * @returns {string}
 */
export const withComment = (answer, comment) => (answer && comment ? answer + ". Comment: " + comment : answer || comment);

/**
 * Build the question-to-answer map from the action a quick card or AskUserQuestion surface sent.
 * context and dataModel hold the user's picks; comments holds the panel's comment boxes, keyed
 * by picker id (q<i>-choice). A question nobody answered has no key.
 * @param {Question[]} questions
 * @param {string} actionName
 * @param {Record<string, unknown>} context
 * @param {unknown} [dataModel]
 * @param {Record<string, string>} [comments]
 * @returns {Record<string, string>}
 */
export function answersFrom(questions, actionName, context, dataModel, comments = {}) {
  /** @type {Record<string, string>} */
  const out = {};
  const list = Array.isArray(context.answers) ? context.answers : isObject(dataModel) && Array.isArray(dataModel.answers) ? dataModel.answers : [];
  if (actionName === "choose") {
    const i = typeof context.question === "number" ? context.question : 0;
    const q = questions[i];
    // Text typed in the quick question's field before the click is a comment on the option.
    if (q && isString(context.label)) out[q.question] = withComment(context.label, textAt(list[i], "other"));
    return out;
  }
  questions.forEach((q, i) => {
    const a = list[i];
    const selected = isObject(a) && Array.isArray(a.selected) ? a.selected.filter(isString) : [];
    const other = textAt(a, "other");
    const comment = (comments["q" + i + "-choice"] ?? "").trim();
    // Return answers in option order, regardless of click order, to match the native picker.
    /** @param {string} label */
    const rank = (label) => { const at = q.options.findIndex((o) => o.label === label); return at < 0 ? q.options.length : at; };
    selected.sort((x, y) => rank(x) - rank(y));
    // The quick question's Send button sends the field as the answer itself.
    const answer = !selected.length && other ? other : withComment(selected.join(", "), comment);
    if (answer) out[q.question] = answer;
  });
  return out;
}

/**
 * The action a panel button sends, as the mod writes it to the outbox.
 * @typedef {object} PanelAction
 * @property {string} name
 * @property {Record<string, unknown>} [context]
 * @property {string} [userMessage]
 * @property {{ extensions?: Record<string, unknown> }} [metadata]
 */

/**
 * What the delivery and the history need to know about the card the action closed.
 * @typedef {object} CardInfo
 * @property {string} surfaceId
 * @property {string | null} [title]
 * @property {Question[]} [quick]
 */

const MAX_TITLE = 80;
const MAX_DATA_MODEL = 4000;
const MAX_QUOTE = 500;

/**
 * The comments typed under the pickers, keyed by picker id, from the action's metadata.
 * @param {PanelAction} action
 * @returns {Record<string, string>}
 */
export function commentsOf(action) {
  const raw = action.metadata?.extensions?.herdr_comments;
  /** @type {Record<string, string>} */
  const out = {};
  if (isObject(raw)) for (const [id, text] of Object.entries(raw)) if (isString(text) && text.trim()) out[id] = text.trim();
  return out;
}

/**
 * The card's title on one line, cut to 80 characters. Without a title, the surface id.
 * @param {CardInfo} card
 * @returns {string}
 */
export function cardLabel(card) {
  const title = (card.title ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim().slice(0, MAX_TITLE).trim();
  return title || card.surfaceId;
}

/**
 * The message the mod sends to an agent's terminal when the user answers a card the agent no longer waits on.
 * dataModel is the one the outbox reply carries, which is absent when the surface has sendDataModel false.
 * @param {CardInfo} card
 * @param {PanelAction} action
 * @param {unknown} [dataModel]
 * @returns {string}
 */
export function deliveryText(card, action, dataModel) {
  const label = cardLabel(card);
  const where = '"' + label + '" (' + card.surfaceId + ")";
  if (action.name === "herdr.dismiss") return "[Huddle] The user dismissed " + where + " without answering. Do not ask it again; continue with what you have.";
  if (action.name === "herdr.answerInTerminal") return "[Huddle] The user wants to answer " + where + " in the terminal instead. Ask it there, in plain text.";
  const context = isObject(action.context) ? action.context : {};
  const comments = commentsOf(action);
  /** @type {Record<string, unknown>} */
  let body;
  if (card.quick) {
    body = { answers: answersFrom(card.quick, action.name, context, dataModel, comments) };
  } else {
    body = { action: action.name, context };
    if (Object.keys(comments).length) body.comments = comments;
    // A data model that does not fit is left out whole: a cut JSON would not parse.
    if (dataModel !== undefined && JSON.stringify(dataModel).length <= MAX_DATA_MODEL) body.dataModel = dataModel;
  }
  return "[Huddle] Answer to " + where + ": " + JSON.stringify(body);
}

/**
 * Whether a surface asks for a secret: a TextField whose variant is obscured.
 * @param {Iterable<{ component?: unknown; variant?: unknown }>} components
 * @returns {boolean}
 */
export function hasObscuredField(components) {
  for (const c of components) if (c.component === "TextField" && c.variant === "obscured") return true;
  return false;
}

/**
 * @typedef {object} HistoryCard
 * @property {string} surfaceId
 * @property {string} terminal
 * @property {string} agent
 * @property {string | null} [title]
 * @property {"ask" | "comment"} kind
 * @property {string} source
 * @property {number} askedAt
 * @property {number} answeredAt
 * @property {Question[]} [quick]
 * @property {boolean} [redacted]
 */

/**
 * The history record for the action that closed a card, or null when it leaves no trace
 * (a discarded comment). A card that asked for a secret is redacted: the record keeps the
 * action name and nothing the user typed. dataModel is the surface's own, used to read what a
 * quick card's field held and a comment's quoted text.
 * @param {HistoryCard} card
 * @param {PanelAction} action
 * @param {unknown} [dataModel]
 * @returns {Record<string, unknown> | null}
 */
export function historyRecord(card, action, dataModel) {
  const context = isObject(action.context) ? action.context : {};
  /** @type {Record<string, unknown>} */
  const record = {
    v: 1, surfaceId: card.surfaceId, terminal: card.terminal, agent: card.agent, title: card.title ?? null, kind: card.kind, source: card.source,
    askedAt: card.askedAt, answeredAt: card.answeredAt,
  };
  if (card.kind === "comment") {
    if (action.name !== "herdr.comment") return null;
    const quote = isObject(dataModel) && isString(dataModel.quote) ? dataModel.quote : "";
    return { ...record, outcome: "comment", comment: String(context.comment ?? "").trim(), quote: quote.slice(0, MAX_QUOTE) };
  }
  if (action.name === "herdr.dismiss") return { ...record, outcome: "dismissed" };
  if (action.name === "herdr.answerInTerminal") return { ...record, outcome: "answerInTerminal" };
  if (card.redacted) return { ...record, outcome: "answered", redacted: true, action: { name: action.name } };
  const comments = commentsOf(action);
  if (card.quick) return { ...record, outcome: "answered", answers: answersFrom(card.quick, action.name, context, dataModel, comments) };
  return { ...record, outcome: "answered", action: { name: action.name, context }, ...(Object.keys(comments).length ? { comments } : {}) };
}
