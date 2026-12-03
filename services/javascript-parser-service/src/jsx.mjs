const NAME_START = /[\p{ID_Start}$_]/u;
const NAME_CONTINUE = /[\p{ID_Continue}$_\u200C\u200D-]/u;

function tagIdentity(node) {
  if (node.type === "JSXIdentifier") return node.name;
  if (node.type === "JSXNamespacedName") return `${node.namespace.name}:${node.name.name}`;
  return `${tagIdentity(node.object)}.${node.property.name}`;
}

/** Read a JSX primary expression. The host parser owns embedded JavaScript expressions. */
export function readJsxTree(text, start, { readExpression, readTypeArguments, skipSpace, record, fail }) {
  let offset = start;
  const children = [];
  const is = token => text.startsWith(token, offset);
  const node = (type, start, fields = {}) => ({ type, start, end: offset, ...fields });

  function take(raw, type = "punct", value = raw) {
    const begin = offset;
    offset += raw.length;
    record({ type, value, raw, start: begin, end: offset, newlineBefore: false });
  }

  function expect(raw) {
    if (!is(raw)) fail(offset, `Expected JSX ${JSON.stringify(raw)}`);
    take(raw);
  }

  function space() {
    offset = skipSpace(offset);
  }

  function identifier() {
    const begin = offset;
    const char = () => offset < text.length ? String.fromCodePoint(text.codePointAt(offset)) : "";
    if (!NAME_START.test(char())) fail(offset, "Expected a JSX identifier");
    offset += char().length;
    while (NAME_CONTINUE.test(char())) offset += char().length;
    const name = text.slice(begin, offset);
    offset = begin;
    take(name, "name");
    return node("JSXIdentifier", begin, { name });
  }

  function name(memberAllowed) {
    let result = identifier();
    space();
    if (is(":")) {
      take(":");
      space();
      return node("JSXNamespacedName", result.start, { namespace: result, name: identifier() });
    }
    while (memberAllowed && is(".")) {
      take(".");
      space();
      result = node("JSXMemberExpression", result.start, { object: result, property: identifier() });
      space();
    }
    return result;
  }

  function expression(mode) {
    const result = readExpression(offset, mode);
    offset = result.end;
    return result;
  }

  function attribute() {
    const begin = offset;
    const attributeName = name(false);
    space();
    let value = null;
    if (is("=")) {
      take("=");
      space();
      const quote = text[offset];
      if (quote === '"' || quote === "'") {
        const end = text.indexOf(quote, offset + 1);
        if (end === -1) fail(offset, "Unterminated JSX attribute");
        const valueStart = offset;
        const raw = text.slice(offset, end + 1);
        take(raw, "string", raw.slice(1, -1));
        value = node("Literal", valueStart, { raw, value: raw.slice(1, -1) });
      } else if (is("{")) value = expression("attribute");
      else if (is("<")) value = nested();
      else fail(offset, "Expected a JSX attribute value");
    }
    return node("JSXAttribute", begin, { end: value?.end ?? attributeName.end, name: attributeName, value });
  }

  function nested() {
    const result = readJsxTree(text, offset, { readExpression, readTypeArguments, skipSpace, record, fail });
    offset = result.end;
    return result;
  }

  expect("<");
  space();
  const fragment = is(">");
  const tagName = fragment ? null : name(true);
  const attributes = [];
  space();
  let typeArguments;
  if (!fragment && readTypeArguments && is("<")) {
    const args = readTypeArguments(offset);
    typeArguments = args.typeArguments;
    offset = args.end;
    space();
  }
  while (!fragment && !is(">") && !is("/")) {
    attributes.push(is("{") ? expression("spread") : attribute());
    space();
  }
  const selfClosing = !fragment && is("/");
  if (selfClosing) {
    take("/");
    space();
  }
  expect(">");
  const opening = fragment ? node("JSXOpeningFragment", start)
    : node("JSXOpeningElement", start, {
      name: tagName, ...(typeArguments && { typeArguments }), attributes, selfClosing,
    });
  if (selfClosing) return node("JSXElement", start, { openingElement: opening, closingElement: null, children });

  while (!is("</")) {
    const begin = offset;
    if (offset === text.length) fail(offset, "Unterminated JSX element");
    if (is("<")) children.push(nested());
    else if (is("{")) children.push(expression("child"));
    else {
      while (offset < text.length && !["<", "{", ">", "}"].includes(text[offset])) offset++;
      if (begin === offset) fail(offset, "Unexpected JSX text punctuation");
      const raw = text.slice(begin, offset);
      offset = begin;
      take(raw, "jsxText");
      children.push(node("JSXText", begin, { raw, value: raw }));
    }
  }

  const closeStart = offset;
  expect("<");
  expect("/");
  space();
  if (fragment) {
    expect(">");
    return node("JSXFragment", start, { openingFragment: opening, closingFragment: node("JSXClosingFragment", closeStart), children });
  }
  const closeName = name(true);
  if (tagIdentity(closeName) !== tagIdentity(tagName)) {
    fail(closeName.start, "Mismatched JSX closing tag");
  }
  space();
  expect(">");
  return node("JSXElement", start, { openingElement: opening, closingElement: node("JSXClosingElement", closeStart, { name: closeName }), children });
}
