// Type grammar for the source parser. Keep type nodes separate from runtime
// expressions so clients can distinguish dependency evidence from execution.
const TYPE_CLASS_MODIFIERS = new Set(["abstract", "accessor", "declare", "override", "private", "protected", "public", "readonly", "static"]);
const TYPE_PARAMETER_PROPERTY_MODIFIERS = new Set(["override", "private", "protected", "public", "readonly"]);
const AMBIENT_DECLARATIONS = new Set(["abstract", "class", "const", "enum", "function", "global", "interface", "let", "module", "namespace", "type", "var"]);

export const withTypeScript = Base => class extends Base {
  consumeTypeOnlyImportModifier() {
    if (!this.isName("type")) return false;
    const next = this.peek();
    const fromBinding = next.value === "from" && this.probe(() => {
      this.advance();
      return ["from", "="].includes(this.peek().value);
    });
    if (next.type === "name" && (next.value !== "from" || fromBinding) || next.value === "{" || next.value === "*") {
      this.advance();
      return true;
    }
    return false;
  }

  consumeDeferredImportModifier() {
    if (!this.isName("defer")) return false;
    const next = this.peek();
    if ([",", "="].includes(next.value)) return false;
    if (next.value === "from" && this.probe(() => {
      this.advance();
      return this.peek().type === "string";
    })) return false;
    this.advance();
    return true;
  }

  consumeTypeOnlySpecifierModifier() {
    if (!this.isName("type")) return false;
    const next = this.peek();
    if (next.value === "as") {
      const isRespecified = this.probe(() => {
        this.advance();
        this.advance();
        return this.is("as") || this.is("}") || this.is(",");
      });
      if (!isRespecified) return false;
    } else if (next.type !== "name" && next.type !== "string") {
      return false;
    }
    this.advance();
    return true;
  }

  isUsingDeclarationAhead(inFor = false) {
    if (!this.isName("using") && !this.isName("await")) return false;
    return this.probe(() => {
      if (this.eat("await") && (this.token.newlineBefore || !this.isName("using"))) return false;
      this.advance();
      if (this.token.newlineBefore) return false;
      if (inFor && this.isName("of")) return ["=", ";", ":"].includes(this.peek().value);
      return this.is("{") || this.isIdentifierReference();
    });
  }

  isForOfWithMissingBinding() {
    return this.isName("of") && this.probe(() => {
      this.advance();
      if (!this.isIdentifierReference()) return false;
      this.advance();
      return this.is(")");
    });
  }

  parseTypeScriptModuleSource() {
    return this.token.type === "string" ? this.parseModuleSource() : this.parseExpression();
  }

  parseImportEquals(start, id, typeOnly) {
    let source = null;
    let moduleReference = null;
    if (this.isName("require") && this.peek().value === "(") {
      this.advance();
      this.expect("(");
      source = this.parseTypeScriptModuleSource();
      this.expect(")");
    } else {
      this.assertTypeName();
      moduleReference = this.parseTypeName(true);
    }
    this.semicolon();
    return this.finish({ type: "TSImportEqualsDeclaration", id, source, moduleReference, importKind: typeOnly ? "type" : "value" }, start);
  }

  parseTypeScriptExport(start) {
    if (this.eat("=")) {
      const expression = this.parseAssignment(false);
      this.semicolon();
      return this.finish({ type: "TSExportAssignment", expression }, start);
    }
    this.expect("as");
    this.expect("namespace");
    const name = this.bindingIdentifierLoose();
    this.semicolon();
    return this.finish({ type: "TSNamespaceExportDeclaration", name }, start);
  }

  parseParameterType(parameter, allowOptional) {
    const optional = allowOptional && this.eat("?");
    const typeAnnotation = this.parseTypeAnnotation();
    if (optional) parameter.optional = true;
    if (typeAnnotation) parameter.typeAnnotation = typeAnnotation;
  }

  parseTypedParameter(allowParameterProperty) {
    const start = this.token.start;
    const decorators = this.parseDecorators();
    const modifiers = allowParameterProperty ? this.parseClassModifiers(true, decorators) : [];
    if (!modifiers.length && this.eat("...")) {
      const argument = this.parseBindingTarget();
      this.parseParameterType(argument, false);
      const parameter = { type: "RestElement", argument };
      if (decorators.length) parameter.decorators = decorators;
      return this.finish(parameter, start);
    }
    const receiver = !modifiers.length && this.isName("this") && this.peek().value === ":";
    const left = receiver ? this.identifierName() : this.parseBindingTarget();
    this.parseParameterType(left, true);
    let parameter = left;
    if (this.eat("=")) {
      if (receiver) this.unexpected("A receiver parameter cannot have an initializer");
      const right = this.parseAssignment(false);
      parameter = this.finish({ type: "AssignmentPattern", left, right }, left.start);
    }
    if (modifiers.length) parameter = this.finish({ type: "TSParameterProperty", parameter, modifiers }, start);
    if (decorators.length) parameter.decorators = decorators;
    return parameter;
  }

  parseDecorators() {
    const decorators = [];
    while (this.is("@")) {
      const start = this.token.start;
      this.advance();
      const expression = this.parseSubscripts(this.parseExpressionAtom(), true, { decorator: true });
      decorators.push(this.finish({ type: "Decorator", expression }, start));
    }
    return decorators;
  }

  parseDecoratedClass(allowAnonymous = false, isStatement = true) {
    const start = this.token.start;
    const decorators = this.parseDecorators();
    const exported = isStatement && this.isName("export");
    let node;
    if (exported) {
      node = this.parseExport();
    } else {
      const abstract = this.eat("abstract");
      node = this.parseClass(start, isStatement, allowAnonymous);
      if (abstract) node.abstract = true;
    }
    const declaration = exported ? node.declaration : node;
    if (isStatement && declaration?.type !== "ClassDeclaration") this.unexpected("Expected a class declaration after decorators");
    declaration.decorators = [...decorators, ...(declaration.decorators ?? [])];
    node.start = start;
    return node;
  }

  parseClassModifiers(parameter = false, decorators = []) {
    const names = parameter ? TYPE_PARAMETER_PROPERTY_MODIFIERS : TYPE_CLASS_MODIFIERS;
    const modifiers = [];
    while (this.token.type === "name" && names.has(this.token.value)) {
      const next = this.peek();
      const propertyFollows = !parameter && (["privateName", "string", "num"].includes(next.type)
        || next.type === "punct" && (["[", "*"].includes(next.value) || this.isName("static") && next.value === "{"));
      if (next.newlineBefore || next.type !== "name" && next.value !== "@" && !propertyFollows) break;
      modifiers.push(this.token.value);
      this.advance();
      decorators.push(...this.parseDecorators());
    }
    return modifiers;
  }

  parseModifiedDeclaration() {
    const next = this.peek();
    const { start, value: modifier } = this.token;
    if (next.newlineBefore) return null;
    const resourceDeclaration = modifier === "declare" && ["await", "using"].includes(next.value)
      && this.probe(() => {
        this.advance();
        return this.isUsingDeclarationAhead();
      });
    if (!resourceDeclaration
      && (modifier === "abstract" ? next.value !== "class" : !AMBIENT_DECLARATIONS.has(next.value))) return null;
    this.advance();
    const declaration = this.isName("global") ? this.parseModuleDeclaration() : this.parseStatement();
    if (!declaration.type.endsWith("Declaration")) this.unexpected("Expected a declaration after a TypeScript modifier");
    declaration.start = start;
    declaration[modifier] = true;
    return declaration;
  }

  isModuleDeclarationAhead() {
    const next = this.peek();
    if (next.newlineBefore) return false;
    if (this.isName("module") && next.type === "string") return true;
    return next.type === "name" && this.probe(() => {
      this.advance();
      this.parseTypeName(true);
      return this.is("{");
    });
  }

  parseModuleDeclaration() {
    const { start, value: kind } = this.token;
    this.advance();
    const external = kind === "module" && this.token.type === "string";
    let id = null;
    if (external) id = this.parseModuleSource();
    else if (kind !== "global") {
      this.assertTypeName();
      id = this.parseTypeName(true);
    }
    let body = null;
    if (!this.is("{") && external) this.semicolon();
    else {
      body = this.parseBlock(true);
      body.type = "TSModuleBlock";
    }
    return this.finish({ type: "TSModuleDeclaration", kind, id, body }, start);
  }

  probe(read) {
    const state = this.scanner.state();
    const { token, lastEnd, inFunction, inAsync, inGenerator, inClassField } = this;
    const tokenCount = this.tokens.length;
    const commentCount = this.scanner.comments.length;
    try {
      return read();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return false;
    } finally {
      this.scanner.restore(state);
      Object.assign(this, { token, lastEnd, inFunction, inAsync, inGenerator, inClassField });
      this.tokens.length = tokenCount;
      for (const comment of this.scanner.comments.splice(commentCount)) this.scanner.commentSeen.delete(comment.start);
    }
  }

  typedArrowLookahead = new Map();

  isTypedArrowAhead() {
    if (!this.is("(") && !this.is("<") && !this.isName("async")) return false;
    const key = `${this.token.start}:${this.inAsync}:${this.inGenerator}:${this.inClassField}`;
    if (this.typedArrowLookahead.has(key)) return this.typedArrowLookahead.get(key);
    const result = this.probe(() => {
      if (this.eat("async") && this.token.newlineBefore) return false;
      if (this.is("<")) {
        const params = this.parseTypeParameters();
        // In TSX a single bare type parameter can begin a JSX element.
        if (this.jsx && params.length === 1 && !params[0].constraint && !params[0].defaultType
          && this.tokens.at(-2)?.value !== ",") return false;
      }
      if (!this.is("(")) return false;
      this.parseParams();
      this.parseTypeAnnotation({ returnPosition: true });
      return this.is("=>") && !this.token.newlineBefore;
    });
    this.typedArrowLookahead.set(key, result);
    return result;
  }

  expressionAfterTypeArguments() {
    if (!this.is("<")) return null;
    return this.probe(() => {
      this.parseTypeArguments();
      if (this.is("(")) return "call";
      if (this.token.type === "template" && this.token.opening) return "tag";
      if (this.isName("as") || this.isName("satisfies") || this.token.type === "eof"
        || this.is(")") || this.is("]") || this.is("}") || this.is(";") || this.is(",")) return "instantiation";
      return false;
    });
  }

  parseTypeAssertion(start, expression, operator) {
    let typeAnnotation;
    if (operator === "as" && this.isName("const")) {
      const typeStart = this.token.start;
      this.advance();
      typeAnnotation = this.finish({ type: "TSConstType" }, typeStart);
    } else {
      typeAnnotation = this.parseType();
    }
    return this.finish({ type: operator === "as" ? "TSAsExpression" : "TSSatisfiesExpression", expression, typeAnnotation }, start);
  }

  readJsxTypeArguments(start) {
    const state = this.scanner.state();
    const token = this.token;
    this.scanner.pos = start;
    try {
      this.token = this.scanner.next();
      const typeArguments = this.parseTypeArguments();
      return { typeArguments, end: this.lastEnd };
    } finally {
      this.token = token;
      this.scanner.restore(state);
    }
  }

  isTypeClose() {
    return this.token.type === "punct" && this.token.value.startsWith(">");
  }

  expectTypeClose() {
    if (!this.isTypeClose()) this.unexpected('Expected ">"');
    if (!this.is(">")) {
      const { start } = this.token;
      this.token = { ...this.token, value: ">", end: start + 1 };
      this.scanner.pos = start + 1;
    }
    this.advance();
  }

  parseType(allowConditional = true) {
    const start = this.token.start;
    const checkType = this.parseTypeList("|", "TSUnionType", () =>
      this.parseTypeList("&", "TSIntersectionType", () => this.parsePostfixType()));
    if (!allowConditional || this.token.newlineBefore || !this.eat("extends")) return checkType;
    const extendsType = this.parseType(false);
    this.expect("?");
    const trueType = this.parseType();
    this.expect(":");
    const falseType = this.parseType();
    return this.finish({ type: "TSConditionalType", checkType, extendsType, trueType, falseType }, start);
  }

  parseTypeList(operator, type, read) {
    const start = this.token.start;
    const leading = this.eat(operator);
    const first = read();
    if (!leading && !this.is(operator)) return first;
    const types = [first];
    while (this.eat(operator)) types.push(read());
    return this.finish({ type, types }, start);
  }

  parsePostfixType() {
    const start = this.token.start;
    let base = this.parsePrimaryType();
    while (!this.token.newlineBefore) {
      if (this.eat("!")) {
        base = this.finish({ type: "TSNonNullableType", typeAnnotation: base, postfix: true }, start);
      } else if (this.is("?") && !this.isTypeStart(this.peek())) {
        this.advance();
        base = this.finish({ type: "TSNullableType", typeAnnotation: base, postfix: true }, start);
      } else if (!this.eat("[")) {
        break;
      } else if (this.eat("]")) {
        base = this.finish({ type: "TSArrayType", elementType: base }, start);
      } else {
        const indexType = this.parseType();
        this.expect("]");
        base = this.finish({ type: "TSIndexedAccessType", objectType: base, indexType }, start);
      }
    }
    return base;
  }

  parsePrimaryType() {
    const start = this.token.start;
    if (this.eat("*")) return this.finish({ type: "TSAllType" }, start);
    if (this.eat("!")) {
      const typeAnnotation = this.parsePrimaryType();
      return this.finish({ type: "TSNonNullableType", typeAnnotation, postfix: false }, start);
    }
    if (this.eat("?")) {
      if ([",", "}", ")", "=", "|"].includes(this.token.value) || this.isTypeClose()) {
        return this.finish({ type: "TSUnknownType" }, start);
      }
      const typeAnnotation = this.parseType();
      return this.finish({ type: "TSNullableType", typeAnnotation, postfix: false }, start);
    }
    if (this.isName("function")) return this.parseClosureFunctionType();
    if (this.isName("import")) return this.parseImportType();
    if (this.eat("this")) return this.finish({ type: "TSThisType" }, start);
    if (this.isName("asserts") && this.peek().type === "name" && !this.peek().newlineBefore) this.unexpected("Expected a return annotation for a type predicate");
    if (this.eat("typeof")) {
      const expression = this.isName("import") ? this.parseImportType() : this.parseTypeName();
      const typeArguments = !this.token.newlineBefore && this.is("<") ? this.parseTypeArguments() : null;
      return this.finish({ type: "TSTypeQuery", expression, typeArguments }, start);
    }
    if (this.isName("keyof") || this.isName("readonly") || this.isName("unique")) {
      const operator = this.token.value;
      this.advance();
      const typeAnnotation = this.parsePostfixType();
      return this.finish({ type: "TSTypeOperator", operator, typeAnnotation }, start);
    }
    const abstract = this.isName("abstract") && this.peek().value === "new" && !this.peek().newlineBefore;
    if (abstract || this.isName("new")) return this.parseTypeConstructor(abstract);
    if (this.is("(") || this.is("<")) {
      if (this.isTypeFunctionAhead()) return this.parseTypeFunction();
    }
    if (this.eat("(")) {
      const typeAnnotation = this.parseType();
      this.expect(")");
      return this.finish({ type: "TSParenthesizedType", typeAnnotation }, start);
    }
    if (this.is("{")) return this.isMappedTypeAhead() ? this.parseMappedType() : this.parseTypeBody();
    if (this.eat("[")) {
      const elementTypes = [];
      while (!this.is("]")) {
        elementTypes.push(this.parseTupleElement());
        if (!this.eat(",")) break;
      }
      this.expect("]");
      return this.finish({ type: "TSTupleType", elementTypes }, start);
    }
    if (this.eat("-")) {
      if (this.token.type !== "num") this.unexpected("Expected a negative literal type");
      const argument = this.parseExpressionAtom();
      const literal = this.finish({ type: "UnaryExpression", operator: "-", prefix: true, argument }, start);
      return this.finish({ type: "TSLiteralType", literal }, start);
    }
    if (this.token.type === "string" || this.token.type === "num" ||
      this.isName("null") || this.isName("true") || this.isName("false")) {
      const literal = this.parseExpressionAtom();
      return this.finish({ type: "TSLiteralType", literal }, start);
    }
    if (this.token.type === "template" && this.token.opening) {
      const template = this.parseTemplate(false, true);
      return template.type === "TemplateLiteral" ? this.finish({ type: "TSLiteralType", literal: template }, start) : template;
    }
    if (this.eat("infer")) {
      const name = this.bindingIdentifierLoose();
      const constraint = this.eat("extends") ? this.parseType(false) : null;
      return this.finish({ type: "TSInferType", name, constraint }, start);
    }
    if (this.token.type !== "name" || this.isTypeReservedName()) this.unexpected("Expected a type");
    const typeName = this.parseTypeName();
    const typeArguments = !this.token.newlineBefore && this.is("<") ? this.parseTypeArguments() : null;
    return this.finish({ type: "TSTypeReference", typeName, typeArguments }, start);
  }

  parseTupleElement() {
    const start = this.token.start;
    const rest = this.eat("...");
    const named = this.token.type === "name" && this.probe(() => {
      this.advance();
      this.eat("?");
      return this.is(":");
    });
    if (named) {
      const name = this.identifierName();
      const optional = this.eat("?");
      this.expect(":");
      const elementType = this.parseType();
      return this.finish({ type: "TSNamedTupleMember", name, elementType, rest, optional }, start);
    }
    const typeAnnotation = this.parseType();
    if (rest) return this.finish({ type: "TSRestType", typeAnnotation }, start);
    if (typeAnnotation.type === "TSNullableType" && typeAnnotation.postfix) {
      return this.finish({ type: "TSOptionalType", typeAnnotation: typeAnnotation.typeAnnotation }, start);
    }
    if (this.eat("?")) return this.finish({ type: "TSOptionalType", typeAnnotation }, start);
    return typeAnnotation;
  }

  isTypeFunctionAhead() {
    return this.probe(() => {
      this.parseTypeParameters();
      this.parseTypeSignatureParameters();
      return this.is("=>");
    });
  }

  parseTypeSignatureParameters() {
    this.expect("(");
    const params = [];
    while (!this.is(")")) {
      const start = this.token.start;
      const rest = this.eat("...");
      const receiver = this.isName("this") && this.peek().value === ":";
      const name = receiver ? this.identifierName() : this.parseBindingTarget();
      const optional = !rest && this.eat("?");
      const annotation = this.parseTypeAnnotation();
      const initializer = this.eat("=") ? this.parseAssignment(false) : null;
      const parameter = { type: "TSSignatureParameter", name, rest, optional, annotation };
      if (initializer) parameter.initializer = initializer;
      params.push(this.finish(parameter, start));
      if (!this.eat(",")) break;
    }
    this.expect(")");
    return params;
  }

  parseTypeFunction() {
    const start = this.token.start;
    const typeParameters = this.parseTypeParameters();
    const params = this.parseTypeSignatureParameters();
    this.expect("=>");
    const returnType = this.parseReturnType();
    return this.finish({ type: "TSFunctionType", typeParameters, params, returnType }, start);
  }

  parseTypeConstructor(abstract) {
    const start = this.token.start;
    if (abstract) this.expect("abstract");
    this.expect("new");
    const typeParameters = this.parseTypeParameters();
    const params = this.parseTypeSignatureParameters();
    this.expect("=>");
    const returnType = this.parseType();
    return this.finish({ type: "TSConstructorType", abstract, typeParameters, params, returnType }, start);
  }

  parseClosureFunctionType() {
    const start = this.token.start;
    const name = this.identifierName();
    if (!this.eat("(")) return this.finish({ type: "TSTypeReference", typeName: name, typeArguments: null }, start);
    const params = [];
    while (!this.is(")")) {
      const paramStart = this.token.start;
      const label = ["this", "new"].includes(this.token.value) && this.peek().value === ":" ? this.identifierName() : null;
      if (label) this.expect(":");
      const rest = this.eat("...");
      const typeAnnotation = this.parseType();
      const optional = this.eat("=");
      params.push(this.finish({ type: "TSClosureFunctionParameter", label, rest, typeAnnotation, optional }, paramStart));
      if (!this.eat(",")) break;
    }
    this.expect(")");
    const returnType = this.parseTypeAnnotation({ returnPosition: true });
    return this.finish({ type: "TSClosureFunctionType", params, returnType }, start);
  }

  isTypeStart(token) {
    if (token.type === "punct") return ["{", "[", "<", "|", "&", "*", "?", "!", "...", "-", "("].includes(token.value);
    if (token.type === "name") return ["new", "function", "import"].includes(token.value) || !this.isTypeReservedName(token);
    return ["string", "num", "template"].includes(token.type);
  }

  isTypeReservedName(token = this.token) {
    return /^(?:break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|finally|for|function|if|in|instanceof|new|return|super|switch|throw|try|var|while|with)$/u.test(token.value);
  }

  parseTypeName(bindingProperties = false) {
    let name = this.identifierName();
    while (this.eat(".")) {
      const right = bindingProperties ? this.bindingIdentifierLoose() : this.identifierName();
      name = this.finish({ type: "TSQualifiedName", left: name, right }, name.start);
    }
    return name;
  }

  parseTypeArguments() {
    this.expect("<");
    const args = [];
    while (!this.isTypeClose()) {
      args.push(this.parseType());
      if (!this.eat(",")) break;
    }
    this.expectTypeClose();
    return args;
  }

  parseTypeParameters() {
    if (!this.eat("<")) return null;
    const params = [];
    while (!this.isTypeClose()) {
      const start = this.token.start;
      const modifiers = [];
      while (this.isName("const") || this.isName("in") || this.isName("out")) {
        const next = this.peek();
        if (next.type !== "name") break;
        if (next.newlineBefore || modifiers.includes(this.token.value)) this.unexpected("Invalid type parameter modifier");
        modifiers.push(this.token.value);
        this.advance();
      }
      if (this.token.type === "name" && (TYPE_CLASS_MODIFIERS.has(this.token.value) || this.isName("async"))
        && this.peek().value === "extends") this.unexpected("Expected a type parameter after the modifier");
      const name = this.bindingIdentifierLoose();
      const constraint = this.eat("extends") ? this.parseType(false) : null;
      const defaultType = this.eat("=") ? this.parseType() : null;
      params.push(this.finish({ type: "TSTypeParameter", name, modifiers, constraint, defaultType }, start));
      if (!this.eat(",")) break;
    }
    this.expectTypeClose();
    return params;
  }

  parseImportType() {
    const start = this.token.start;
    this.expect("import");
    this.expect("(");
    const argument = this.parseType();
    const source = argument.type === "TSLiteralType" ? argument.literal : null;
    const options = this.eat(",") ? this.parseImportTypeOptions() : null;
    this.expect(")");
    const qualifier = this.eat(".") ? this.parseTypeName() : null;
    const typeArguments = !this.token.newlineBefore && this.is("<") ? this.parseTypeArguments() : null;
    const node = { type: "TSImportType", source, options, qualifier, typeArguments };
    if (!source) node.argument = argument;
    return this.finish(node, start);
  }

  parseImportTypeOptions() {
    const start = this.token.start;
    this.expect("{");
    const keyStart = this.token.start;
    if (!this.isName("with") && !this.isName("assert")) this.unexpected("Expected import type attributes");
    const keyword = this.identifierName();
    this.expect(":");
    this.expect("{");
    const attributes = [];
    while (!this.is("}")) {
      const attrStart = this.token.start;
      const key = this.moduleExportName();
      this.expect(":");
      const value = this.parseAssignment(false);
      attributes.push(this.finish({ type: "ImportAttribute", key, value }, attrStart));
      if (!this.eat(",") && !this.eat(";")) break;
    }
    this.expect("}");
    const attributeClause = this.finish({ type: "TSImportTypeAttributeClause", keyword, attributes }, keyStart);
    this.eat(",");
    this.expect("}");
    return this.finish({ type: "TSImportTypeOptions", attributeClause }, start);
  }

  isMappedTypeAhead() {
    return this.probe(() => {
      this.expect("{");
      if (this.is("+") || this.is("-")) this.advance();
      this.eat("readonly");
      if (!this.eat("[") || this.token.type !== "name") return false;
      this.advance();
      return this.isName("in");
    });
  }

  parseMappedType() {
    const start = this.token.start;
    this.expect("{");
    const readonly = this.parseMappedModifier("readonly");
    this.expect("[");
    const name = this.bindingIdentifierLoose();
    this.expect("in");
    const keyType = this.parseType();
    const nameType = this.eat("as") ? this.parseType() : null;
    this.expect("]");
    const optional = this.parseMappedModifier("?");
    const annotation = this.parseTypeAnnotation();
    this.eat(";");
    const members = [];
    while (!this.is("}")) members.push(this.parseTypeMember());
    this.advance();
    const node = { type: "TSMappedType", readonly, name, keyType, nameType, optional, annotation };
    if (members.length) node.members = members;
    return this.finish(node, start);
  }

  parseMappedModifier(keyword) {
    if (this.eat(keyword)) return true;
    if (!this.is("+") && !this.is("-")) return false;
    const modifier = this.token.value;
    this.advance();
    this.expect(keyword);
    return modifier;
  }

  parseTypeBody() {
    const start = this.token.start;
    this.expect("{");
    const members = [];
    while (!this.is("}")) members.push(this.parseTypeMember());
    this.expect("}");
    return this.finish({ type: "TSTypeLiteral", members }, start);
  }

  parseTypeMember() {
    const start = this.token.start;
    const constructor = this.isName("new") && ["(", "<"].includes(this.peek().value);
    if (constructor || this.is("(") || this.is("<")) {
      if (constructor) this.advance();
      const typeParameters = this.parseTypeParameters();
      const params = this.parseTypeSignatureParameters();
      const annotation = this.parseTypeAnnotation({ returnPosition: !constructor });
      this.expectTypeMemberSeparator();
      return this.finish({ type: constructor ? "TSConstructSignature" : "TSCallSignature", typeParameters, params, annotation }, start);
    }
    const readonly = this.isName("readonly") && this.isTypeMemberNameAhead() && this.eat("readonly");
    if (this.isTypeIndexSignatureAhead()) return this.parseTypeIndexSignature(start, readonly);
    let accessor = null;
    if ((this.isName("get") || this.isName("set")) && this.isTypeMemberNameAhead()) {
      accessor = this.token.value;
      this.advance();
    }
    const { key, computed } = this.parsePropertyName();
    const optional = this.eat("?");
    if (accessor && optional) this.unexpected("Unexpected optional marker on accessor");
    const typeParameters = this.parseTypeParameters();
    const params = accessor || typeParameters || this.is("(") ? this.parseTypeSignatureParameters() : null;
    const annotation = this.parseTypeAnnotation({ returnPosition: Boolean(params) });
    this.expectTypeMemberSeparator();
    const member = { type: params ? "TSMethodSignature" : "TSPropertySignature", key, computed, readonly, optional };
    if (accessor) member.kind = accessor;
    if (params) Object.assign(member, { typeParameters, params });
    member.annotation = annotation;
    return this.finish(member, start);
  }

  isTypeMemberNameAhead() {
    const next = this.peek();
    return !next.newlineBefore && (["name", "string", "num"].includes(next.type) || next.type === "punct" && next.value === "[");
  }

  isTypeIndexSignatureAhead() {
    return this.is("[") && this.probe(() => {
      this.advance();
      if (this.token.type !== "name") return false;
      this.advance();
      return this.is(":");
    });
  }

  parseTypeIndexSignature(start, readonly) {
    this.expect("[");
    const name = this.bindingIdentifierLoose();
    const indexType = this.parseTypeAnnotation();
    if (!indexType) this.unexpected("Expected an index signature parameter type");
    this.expect("]");
    const annotation = this.parseTypeAnnotation();
    if (!annotation) this.unexpected("Expected an index signature value type");
    this.expectTypeMemberSeparator();
    return this.finish({ type: "TSIndexSignature", readonly, name, indexType, annotation }, start);
  }

  expectTypeMemberSeparator() {
    if (!this.eat(";") && !this.eat(",") && !this.is("}") && !this.token.newlineBefore) {
      this.unexpected("Expected a type member separator");
    }
  }

  parseTypeAnnotation({ returnPosition = false } = {}) {
    if (!this.is(":")) return null;
    const start = this.token.start;
    this.advance();
    const typeAnnotation = returnPosition ? this.parseReturnType() : this.parseType();
    return this.finish({ type: "TSTypeAnnotation", typeAnnotation }, start);
  }

  parseReturnType() {
    if (this.token.type !== "name") return this.parseType();
    const start = this.token.start;
    const next = this.peek();
    const asserts = this.isName("asserts") && next.type === "name" && next.value !== "is" && !next.newlineBefore;
    const narrows = next.type === "name" && next.value === "is" && !next.newlineBefore;
    if (!asserts && !narrows) return this.parseType();
    if (asserts) this.advance();
    const parameterName = this.isName("this") ? this.identifierName() : this.bindingIdentifierLoose();
    const typeAnnotation = this.eat("is") ? this.parseType() : null;
    return this.finish({ type: "TSTypePredicate", asserts, parameterName, typeAnnotation }, start);
  }

  parseEnum(isConst = false) {
    const start = this.token.start;
    if (isConst) this.expect("const");
    this.expect("enum");
    const id = this.bindingIdentifierLoose();
    this.expect("{");
    const members = [];
    while (!this.is("}")) {
      const memberStart = this.token.start;
      const { key, computed } = this.parsePropertyName();
      const initializer = this.eat("=") ? this.parseAssignment(false) : null;
      members.push(this.finish({ type: "TSEnumMember", key, computed, initializer }, memberStart));
      if (!this.eat(",")) break;
    }
    this.expect("}");
    return this.finish({ type: "TSEnumDeclaration", id, const: isConst, members }, start);
  }

  parseTypeAlias() {
    const start = this.token.start;
    this.expect("type");
    const id = this.bindingIdentifierLoose();
    const typeParameters = this.parseTypeParameters();
    this.expect("=");
    const typeAnnotation = this.parseType();
    this.semicolon();
    return this.finish({ type: "TSTypeAliasDeclaration", id, typeParameters, typeAnnotation }, start);
  }

  parseInterface() {
    const start = this.token.start;
    this.expect("interface");
    const id = this.bindingIdentifierLoose();
    const typeParameters = this.parseTypeParameters();
    const heritage = this.eat("extends") ? this.parseTypeHeritage("TSInterfaceHeritage") : [];
    const body = this.parseTypeBody();
    return this.finish({ type: "TSInterfaceDeclaration", id, typeParameters, heritage, body }, start);
  }

  assertTypeName() {
    if (this.token.type !== "name" || this.isTypeReservedName()
      || this.isName("implements") || this.isName("import") || this.isName("this")) {
      this.unexpected("Expected a qualified type name");
    }
  }

  parseTypeHeritage(type) {
    const heritage = [];
    do {
      // A brace normally starts the declaration body. An object literal
      // operand can precede a second brace or another heritage operand.
      if (this.is("{") && !this.probe(() => {
        this.parseObjectLiteral();
        return this.is("{") || this.is(",");
      })) break;
      const start = this.token.start;
      const qualifiedName = this.token.type === "name" && this.probe(() => {
        this.assertTypeName();
        this.parseTypeName();
        if (this.is("<")) this.parseTypeArguments();
        return this.is("{") || this.is(",");
      });
      let expression = qualifiedName ? this.parseTypeName() : this.parseSubscripts(this.parseExpressionAtom(), true);
      let typeArguments = this.is("<") ? this.parseTypeArguments() : null;
      if (expression.type === "TSInstantiationExpression" && !expression.parenthesized) {
        typeArguments = expression.typeArguments;
        expression = expression.expression;
      }
      heritage.push(this.finish({ type, expression, typeArguments }, start));
    } while (this.eat(","));
    return heritage;
  }
};
