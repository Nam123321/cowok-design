// @story 17.5
// @implements AC-02 (Deterministic [data-ff-id] AST Span Indexer reusing oxc_ast 0.157.0)
//! Indexes `[data-ff-id]` attributes and exact byte spans across both TSX/JSX (via `oxc_parser`)
//! and HTML documents without adding Oxc dependencies outside `constraint-engine`.

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    BindingPattern, Declaration, ExportDefaultDeclarationKind, Expression, JSXAttributeItem,
    JSXAttributeName, JSXAttributeValue, JSXChild, JSXElement, JSXElementName, ObjectPropertyKind,
    Statement, VariableDeclarator,
};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfIdSpanEntry {
    pub ff_id: String,
    pub tag_name: String,
    pub byte_start: u32,
    pub byte_end: u32,
    pub line: u32,
    pub column: u32,
}

fn byte_offset_to_line_col(source: &str, byte_offset: usize) -> (u32, u32) {
    let clamped = byte_offset.min(source.len());
    let mut line: u32 = 1;
    let mut last_line_start: usize = 0;
    for (idx, b) in source.as_bytes()[..clamped].iter().enumerate() {
        if *b == b'\n' {
            line += 1;
            last_line_start = idx + 1;
        }
    }
    let col = source[last_line_start..clamped].chars().count() as u32 + 1;
    (line, col)
}

fn jsx_name_to_string(name: &JSXElementName<'_>) -> String {
    match name {
        JSXElementName::Identifier(id) => id.name.as_str().to_string(),
        JSXElementName::IdentifierReference(id) => id.name.as_str().to_string(),
        JSXElementName::MemberExpression(m) => {
            let mut cur = m.property.name.as_str().to_string();
            let mut obj = &m.object;
            loop {
                match obj {
                    oxc_ast::ast::JSXMemberExpressionObject::IdentifierReference(id) => {
                        cur = format!("{}.{}", id.name.as_str(), cur);
                        break;
                    }
                    oxc_ast::ast::JSXMemberExpressionObject::MemberExpression(nested) => {
                        cur = format!("{}.{}", nested.property.name.as_str(), cur);
                        obj = &nested.object;
                    }
                    oxc_ast::ast::JSXMemberExpressionObject::ThisExpression(_) => {
                        cur = format!("this.{cur}");
                        break;
                    }
                }
            }
            cur
        }
        JSXElementName::NamespacedName(ns) => {
            format!("{}:{}", ns.namespace.name.as_str(), ns.name.name.as_str())
        }
        JSXElementName::ThisExpression(_) => "this".to_string(),
    }
}

fn extract_jsx_ff_id(el: &JSXElement<'_>) -> Option<String> {
    for attr in &el.opening_element.attributes {
        let JSXAttributeItem::Attribute(a) = attr else {
            continue;
        };
        let attr_name = match &a.name {
            JSXAttributeName::Identifier(id) => id.name.as_str(),
            JSXAttributeName::NamespacedName(ns) => ns.name.name.as_str(),
        };
        if attr_name != "data-ff-id" {
            continue;
        }
        match &a.value {
            Some(JSXAttributeValue::StringLiteral(lit)) => {
                let trimmed = lit.value.as_str()?.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
            Some(JSXAttributeValue::ExpressionContainer(expr_box)) => {
                if let Some(Expression::StringLiteral(lit)) = expr_box.expression.as_expression() {
                    let trimmed = lit.value.as_str()?.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_string());
                    }
                }
            }
            _ => {}
        }
    }
    None
}

fn walk_jsx_element(source: &str, el: &JSXElement<'_>, out: &mut Vec<FfIdSpanEntry>) {
    if let Some(ff_id) = extract_jsx_ff_id(el) {
        let span = el.span();
        let (line, column) = byte_offset_to_line_col(source, span.start as usize);
        out.push(FfIdSpanEntry {
            ff_id,
            tag_name: jsx_name_to_string(&el.opening_element.name),
            byte_start: span.start,
            byte_end: span.end,
            line,
            column,
        });
    }
    for attr in &el.opening_element.attributes {
        match attr {
            JSXAttributeItem::Attribute(a) => {
                if let Some(JSXAttributeValue::ExpressionContainer(expr_box)) = &a.value {
                    if let Some(inner) = expr_box.expression.as_expression() {
                        walk_expr(source, inner, out);
                    }
                } else if let Some(JSXAttributeValue::Element(nested)) = &a.value {
                    walk_jsx_element(source, nested, out);
                } else if let Some(JSXAttributeValue::Fragment(frag)) = &a.value {
                    walk_jsx_children(source, &frag.children, out);
                }
            }
            JSXAttributeItem::SpreadAttribute(spread) => {
                walk_expr(source, &spread.argument, out);
            }
        }
    }
    walk_jsx_children(source, &el.children, out);
}

fn walk_jsx_children(source: &str, children: &[JSXChild<'_>], out: &mut Vec<FfIdSpanEntry>) {
    for child in children {
        match child {
            JSXChild::Element(el) => walk_jsx_element(source, el, out),
            JSXChild::Fragment(frag) => walk_jsx_children(source, &frag.children, out),
            JSXChild::ExpressionContainer(expr_box) => {
                if let Some(inner) = expr_box.expression.as_expression() {
                    walk_expr(source, inner, out);
                }
            }
            JSXChild::Spread(sp) => walk_expr(source, &sp.expression, out),
            _ => {}
        }
    }
}

fn walk_expr(source: &str, expr: &Expression<'_>, out: &mut Vec<FfIdSpanEntry>) {
    match expr {
        Expression::JSXElement(el) => walk_jsx_element(source, el, out),
        Expression::JSXFragment(frag) => walk_jsx_children(source, &frag.children, out),
        Expression::ParenthesizedExpression(p) => walk_expr(source, &p.expression, out),
        Expression::TSAsExpression(ts) => walk_expr(source, &ts.expression, out),
        Expression::TSSatisfiesExpression(ts) => walk_expr(source, &ts.expression, out),
        Expression::TSNonNullExpression(ts) => walk_expr(source, &ts.expression, out),
        Expression::TSTypeAssertion(ts) => walk_expr(source, &ts.expression, out),
        Expression::ArrowFunctionExpression(arrow) => match &arrow.body {
            oxc_ast::ast::ArrowFunctionBody::FunctionBody(b) => {
                walk_statements(source, &b.statements, out);
            }
            _ => {
                if let Some(expr) = arrow.body.as_expression() {
                    walk_expr(source, expr, out);
                }
            }
        },
        Expression::FunctionExpression(func) => {
            if let Some(body) = &func.body {
                walk_statements(source, &body.statements, out);
            }
        }
        Expression::ConditionalExpression(c) => {
            walk_expr(source, &c.test, out);
            walk_expr(source, &c.consequent, out);
            walk_expr(source, &c.alternate, out);
        }
        Expression::LogicalExpression(l) => {
            walk_expr(source, &l.left, out);
            walk_expr(source, &l.right, out);
        }
        Expression::BinaryExpression(b) => {
            walk_expr(source, &b.left, out);
            walk_expr(source, &b.right, out);
        }
        Expression::SequenceExpression(seq) => {
            for e in &seq.expressions {
                walk_expr(source, e, out);
            }
        }
        Expression::CallExpression(call) => {
            walk_expr(source, &call.callee, out);
            for arg in &call.arguments {
                if let Some(e) = arg.as_expression() {
                    walk_expr(source, e, out);
                }
            }
        }
        Expression::ArrayExpression(arr) => {
            for el in &arr.elements {
                if let Some(e) = el.as_expression() {
                    walk_expr(source, e, out);
                }
            }
        }
        Expression::ObjectExpression(obj) => {
            for prop in &obj.properties {
                match prop {
                    ObjectPropertyKind::ObjectProperty(p) => walk_expr(source, &p.value, out),
                    ObjectPropertyKind::SpreadProperty(sp) => walk_expr(source, &sp.argument, out),
                }
            }
        }
        Expression::AssignmentExpression(a) => walk_expr(source, &a.right, out),
        Expression::ChainExpression(chain) => match &chain.expression {
            oxc_ast::ast::ChainElement::CallExpression(call) => {
                walk_expr(source, &call.callee, out);
                for arg in &call.arguments {
                    if let Some(e) = arg.as_expression() {
                        walk_expr(source, e, out);
                    }
                }
            }
            oxc_ast::ast::ChainElement::StaticMemberExpression(m) => {
                walk_expr(source, &m.object, out);
            }
            oxc_ast::ast::ChainElement::ComputedMemberExpression(m) => {
                walk_expr(source, &m.object, out);
                walk_expr(source, &m.expression, out);
            }
            _ => {}
        },
        Expression::AwaitExpression(a) => walk_expr(source, &a.argument, out),
        Expression::TemplateLiteral(tpl) => {
            for e in &tpl.expressions {
                walk_expr(source, e, out);
            }
        }
        _ => {}
    }
}

fn walk_var_declarator(source: &str, decl: &VariableDeclarator<'_>, out: &mut Vec<FfIdSpanEntry>) {
    if let Some(init) = &decl.init {
        walk_expr(source, init, out);
    }
    if let BindingPattern::AssignmentPattern(ap) = &decl.id {
        walk_expr(source, &ap.right, out);
    }
}

fn walk_declaration(source: &str, decl: &Declaration<'_>, out: &mut Vec<FfIdSpanEntry>) {
    match decl {
        Declaration::VariableDeclaration(var) => {
            for d in &var.declarations {
                walk_var_declarator(source, d, out);
            }
        }
        Declaration::FunctionDeclaration(func) => {
            if let Some(body) = &func.body {
                walk_statements(source, &body.statements, out);
            }
        }
        Declaration::ClassDeclaration(cls) => {
            for el in &cls.body.body {
                match el {
                    oxc_ast::ast::ClassElement::MethodDefinition(m) => {
                        if let Some(body) = &m.value.body {
                            walk_statements(source, &body.statements, out);
                        }
                    }
                    oxc_ast::ast::ClassElement::PropertyDefinition(p) => {
                        if let Some(val) = &p.value {
                            walk_expr(source, val, out);
                        }
                    }
                    oxc_ast::ast::ClassElement::StaticBlock(sb) => {
                        walk_statements(source, &sb.body, out);
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

fn walk_statements(source: &str, stmts: &[Statement<'_>], out: &mut Vec<FfIdSpanEntry>) {
    for stmt in stmts {
        match stmt {
            Statement::ExpressionStatement(e) => walk_expr(source, &e.expression, out),
            Statement::ReturnStatement(r) => {
                if let Some(arg) = &r.argument {
                    walk_expr(source, arg, out);
                }
            }
            Statement::BlockStatement(b) => walk_statements(source, &b.body, out),
            Statement::IfStatement(i) => {
                walk_expr(source, &i.test, out);
                walk_statements(source, std::slice::from_ref(&i.consequent), out);
                if let Some(alt) = &i.alternate {
                    walk_statements(source, std::slice::from_ref(alt), out);
                }
            }
            Statement::TryStatement(tr) => {
                walk_statements(source, &tr.block.body, out);
                if let Some(h) = &tr.handler {
                    walk_statements(source, &h.body.body, out);
                }
                if let Some(fin) = &tr.finalizer {
                    walk_statements(source, &fin.body, out);
                }
            }
            Statement::SwitchStatement(sw) => {
                walk_expr(source, &sw.discriminant, out);
                for c in &sw.cases {
                    walk_statements(source, &c.consequent, out);
                }
            }
            Statement::ForStatement(f) => {
                walk_statements(source, std::slice::from_ref(&f.body), out);
            }
            Statement::ForOfStatement(f) => {
                walk_expr(source, &f.right, out);
                walk_statements(source, std::slice::from_ref(&f.body), out);
            }
            Statement::ForInStatement(f) => {
                walk_expr(source, &f.right, out);
                walk_statements(source, std::slice::from_ref(&f.body), out);
            }
            Statement::ExportDeclaration(exp) => walk_declaration(source, &exp.declaration, out),
            Statement::ExportDefaultDeclaration(exp) => match &exp.declaration {
                ExportDefaultDeclarationKind::FunctionDeclaration(func) => {
                    if let Some(body) = &func.body {
                        walk_statements(source, &body.statements, out);
                    }
                }
                _ => {
                    if let Some(e) = exp.declaration.as_expression() {
                        walk_expr(source, e, out);
                    }
                }
            },
            other => {
                if let Some(d) = other.as_declaration() {
                    walk_declaration(source, d, out);
                }
            }
        }
    }
}

fn scan_html_ff_ids(source: &str) -> Vec<FfIdSpanEntry> {
    let mut entries = Vec::new();
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;

    while i < len {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        if source[i..].starts_with("<!--") {
            if let Some(end) = source[i + 4..].find("-->") {
                i += 4 + end + 3;
                continue;
            }
            break;
        }
        if i + 1 >= len || bytes[i + 1] == b'/' || bytes[i + 1] == b'!' || bytes[i + 1] == b'?' {
            i += 1;
            continue;
        }
        let tag_start = i;
        let mut cursor = i + 1;
        while cursor < len
            && (bytes[cursor].is_ascii_alphanumeric()
                || bytes[cursor] == b'-'
                || bytes[cursor] == b':')
        {
            cursor += 1;
        }
        if cursor == tag_start + 1 {
            i += 1;
            continue;
        }
        let tag_name = source[tag_start + 1..cursor].to_string();
        let mut quote: Option<u8> = None;
        while cursor < len {
            let b = bytes[cursor];
            if let Some(q) = quote {
                if b == q {
                    quote = None;
                }
                cursor += 1;
                continue;
            }
            if b == b'"' || b == b'\'' {
                quote = Some(b);
                cursor += 1;
                continue;
            }
            if b == b'>' {
                cursor += 1;
                break;
            }
            cursor += 1;
        }
        let open_tag_slice = &source[tag_start..cursor];
        if let Some(ff_id) = extract_attr_value_case_insensitive(open_tag_slice, "data-ff-id") {
            let (line, column) = byte_offset_to_line_col(source, tag_start);
            entries.push(FfIdSpanEntry {
                ff_id,
                tag_name: tag_name.clone(),
                byte_start: tag_start as u32,
                byte_end: cursor as u32,
                line,
                column,
            });
        }
        let lower_tag = tag_name.to_ascii_lowercase();
        if lower_tag == "script" || lower_tag == "style" {
            let close_pat = format!("</{lower_tag}>");
            if let Some(rel) = source[cursor..].to_ascii_lowercase().find(&close_pat) {
                i = cursor + rel + close_pat.len();
                continue;
            }
        }
        i = cursor;
    }

    entries
}

fn extract_attr_value_case_insensitive(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = attr_name.to_ascii_lowercase();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find(&needle) {
        let idx = pos + rel;
        let prev_ok = idx == 0
            || lower.as_bytes()[idx - 1].is_ascii_whitespace()
            || lower.as_bytes()[idx - 1] == b'<';
        let after_idx = idx + needle.len();
        if !prev_ok || after_idx >= tag.len() {
            pos = after_idx;
            continue;
        }
        let rest = tag[after_idx..].trim_start();
        if !rest.starts_with('=') {
            pos = after_idx;
            continue;
        }
        let val_part = rest[1..].trim_start();
        let val = if let Some(stripped) = val_part.strip_prefix('"') {
            stripped.split('"').next()
        } else if let Some(stripped) = val_part.strip_prefix('\'') {
            stripped.split('\'').next()
        } else {
            val_part
                .split(|c: char| c.is_ascii_whitespace() || c == '>')
                .next()
        };
        if let Some(v) = val {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
        pos = after_idx;
    }
    None
}

/// Indexes `[data-ff-id]` attributes and byte spans across HTML or TSX/JSX sources.
pub fn index_ff_ids_in_source(source: &str, filename: &str) -> Result<Vec<FfIdSpanEntry>, String> {
    let lower = filename.trim().to_ascii_lowercase();
    if lower.ends_with(".html") || lower.ends_with(".htm") {
        return Ok(scan_html_ff_ids(source));
    }

    let source_type = SourceType::from_path(filename).unwrap_or_else(|_| SourceType::tsx());
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, source_type).parse();
    if !parsed.diagnostics.is_empty() {
        return Err(format!(
            "Failed to parse JSX/TSX source '{filename}' for [data-ff-id] indexing"
        ));
    }

    let mut entries = Vec::new();
    walk_statements(source, &parsed.program.body, &mut entries);
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tsx_round_trip_indexes_exact_utf8_byte_spans() {
        let tsx = r#"export function Hero({ items }: { items?: string[] }) {
  try {
    return (
      <section data-ff-id="hero-stage">
        <h1 data-ff-id="hero-title">Thiết kế mượt mà</h1>
        <cowok-glass data-ff-id={"fx-glass-1"} />
        {items?.map((it) => <span key={it} data-ff-id="mapped-item">{it}</span>)}
      </section>
    );
  } catch {
    return <div data-ff-id="fallback-box" />;
  }
}"#;
        let entries = index_ff_ids_in_source(tsx, "Hero.tsx").expect("tsx parse succeeds");
        assert_eq!(entries.len(), 5);
        assert_eq!(entries[0].ff_id, "hero-stage");
        assert_eq!(entries[0].tag_name, "section");
        assert_eq!(entries[0].line, 4);
        assert_eq!(entries[1].ff_id, "hero-title");
        assert_eq!(entries[2].ff_id, "fx-glass-1");
        assert_eq!(entries[2].tag_name, "cowok-glass");
        assert_eq!(entries[3].ff_id, "mapped-item");
        assert_eq!(entries[4].ff_id, "fallback-box");
        for entry in &entries {
            let slice = &tsx[entry.byte_start as usize..entry.byte_end as usize];
            assert!(
                slice.contains(&entry.ff_id),
                "byte slice must contain ff_id '{}': {}",
                entry.ff_id,
                slice
            );
        }
    }

    #[test]
    fn html_round_trip_ignores_script_and_comments_and_extracts_ff_ids() {
        let html = r#"<!doctype html>
<html>
<body>
  <!-- <div data-ff-id="commented-out"></div> -->
  <section data-ff-id="stage-root">
    <cowok-relight data-ff-id="relight-hero"><img src="./hero.webp" alt="Hero"></cowok-relight>
  </section>
  <script>const s = '<div data-ff-id="inside-script"></div>';</script>
</body>
</html>"#;
        let entries = index_ff_ids_in_source(html, "index.html").expect("html scan succeeds");
        let ids: Vec<&str> = entries.iter().map(|e| e.ff_id.as_str()).collect();
        assert_eq!(ids, vec!["stage-root", "relight-hero"]);
        for entry in &entries {
            let tag = &html[entry.byte_start as usize..entry.byte_end as usize];
            assert!(tag.starts_with('<') && tag.ends_with('>'));
            assert!(tag.contains(&entry.ff_id));
        }
    }
}
