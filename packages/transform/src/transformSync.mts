import { parseSync, type Node, type ParseResult } from 'oxc-parser';
import { walk, ScopeTracker, type ScopeTrackerImport } from 'oxc-walker';
import MagicString from 'magic-string';
import shakerEvaluator from '@griffel/transform-shaker';

import type { TransformResolver } from './evaluation/module.mjs';
import type { Evaluator, EvalRule, TransformPerfIssue } from './evaluation/types.mjs';
import {
  resolveStyleRulesForSlots,
  resolveResetStyleRules,
  resolveStaticStyleRules,
  type GriffelStyle,
  type GriffelStaticStyles,
  type CSSRulesByBucket,
  type GriffelResetStyle,
} from '@griffel/core';

import { batchEvaluator } from './evaluation/batchEvaluator.mjs';
import { fluentTokensPlugin } from './evaluation/fluentTokensPlugin.mjs';
import type { AstEvaluatorPlugin } from './evaluation/types.mjs';
import { CSS_EXTRACTION_DISABLE_COMMENT } from './constants.mjs';
import { dedupeCSSRules } from './utils/dedupeCSSRules.mjs';
import { generateTransformMetadata, type ProcessedStyleCall } from './generateTransformMetadata.mjs';
import type { StyleCall, TransformMetadata } from './types.mjs';

export type TransformOptions = {
  filename: string;

  /** Custom module resolver used to resolve imports inside evaluated modules. */
  resolveModule: TransformResolver;

  classNameHashSalt?: string;

  /**
   * Returns the evaluated CSS rules in the file result metadata
   * @default false
   */
  generateMetadata?: boolean;

  /**
   * Removes CSS rules from the code, a caller has to emit "cssRulesByBucket". When disabled, calls are still compiled,
   * but CSS rules stay in the code and are inserted in runtime. Imported assets are evaluated to internal markers that
   * are not valid there, a caller has to reject them in "resolveModule".
   * @default true
   */
  extractCSS?: boolean;

  /** Defines set of modules and imports handled by a transformPlugin. */
  importsToTransform?: string[];

  /** Defines the set of function names that should be treated as Griffel style calls. */
  functionsToTransform?: FunctionKinds[];

  /** The set of rules that defines how the matched files will be transformed during the evaluation. */
  evaluationRules?: EvalRule[];

  /** Plugins for extending AST evaluation with custom node handling. */
  astEvaluationPlugins?: AstEvaluatorPlugin[];

  /**
   * Collects performance issues (CJS modules, barrel re-exports) during evaluation.
   * @default false
   */
  collectPerfIssues?: boolean;
};

export type TransformResult = {
  code: string;
  cssRulesByBucket?: CSSRulesByBucket;
  usedProcessing: boolean;
  usedVMForEvaluation: boolean;
  perfIssues?: TransformPerfIssue[];
  metadata?: TransformMetadata;
};

type FunctionKinds = 'makeStyles' | 'makeResetStyles' | 'makeStaticStyles';

// JSX is also used in ".js" files, "oxc-parser" handles it only in ".jsx" by default
const JS_EXTENSION_RE = /\.m?js$/;

const EXPORT_STAR_RE = /export\s+\*\s+from\s/;

function wrapWithPerfIssues(evaluator: Evaluator, perfIssues: TransformPerfIssue[]): Evaluator {
  return (filename, text, only) => {
    const result = evaluator(filename, text, only);

    if (result.moduleKind === 'cjs') {
      perfIssues.push({ type: 'cjs-module', dependencyFilename: filename });
    } else if (EXPORT_STAR_RE.test(result.code)) {
      perfIssues.push({ type: 'barrel-export-star', dependencyFilename: filename });
    }

    return result;
  };
}

/** Functions that only compute classes, CSS is expected to be present on a page. */
const EXTRACTED_RUNTIME_IDENTIFIERS: Record<FunctionKinds, string> = {
  makeStyles: '__css',
  makeResetStyles: '__resetCSS',
  makeStaticStyles: '__staticCSS',
};

/** Functions that compute classes and insert the CSS passed to them. */
const INSERTING_RUNTIME_IDENTIFIERS: Record<FunctionKinds, string> = {
  makeStyles: '__styles',
  makeResetStyles: '__resetStyles',
  makeStaticStyles: '__staticStyles',
};

/**
 * The marker is only recognized as the first comment of a file to keep it predictable: a mention
 * of it anywhere else (including in a string) does not silently disable the extraction.
 */
function hasCSSExtractionDisableComment(parseResult: ParseResult): boolean {
  return parseResult.comments[0]?.value.trim() === CSS_EXTRACTION_DISABLE_COMMENT;
}

function concatCSSRulesByBucket(bucketA: CSSRulesByBucket = {}, bucketB: CSSRulesByBucket) {
  // eslint-disable-next-line guard-for-in
  for (const cssBucketName in bucketB) {
    const bucketName = cssBucketName as keyof CSSRulesByBucket;
    const bucketBEntries = bucketB[bucketName] ?? [];

    if (bucketA[bucketName]) {
      bucketA[bucketName].push(...bucketBEntries);
    } else {
      // Copy instead of borrowing the reference: later calls push into `bucketA[bucketName]`,
      // which would otherwise mutate the caller's array (and the CSS rules captured for metadata).
      bucketA[bucketName] = [...bucketBEntries];
    }
  }

  return bucketA;
}

/**
 * Transforms passed source code with oxc-parser and oxc-walker instead of Babel.
 */
export function transformSync(sourceCode: string, options: TransformOptions): TransformResult {
  const perfIssues = options.collectPerfIssues ? ([] as TransformPerfIssue[]) : undefined;

  const {
    filename,
    resolveModule,
    classNameHashSalt = '',
    generateMetadata = false,
    extractCSS = true,
    importsToTransform = ['@griffel/core', '@griffel/react', '@fluentui/react-components'],
    functionsToTransform = ['makeStyles', 'makeResetStyles', 'makeStaticStyles'],
    evaluationRules = [{ action: perfIssues ? wrapWithPerfIssues(shakerEvaluator, perfIssues) : shakerEvaluator }],
    astEvaluationPlugins = [fluentTokensPlugin],
  } = options;

  if (!filename) {
    throw new Error('Transform error: "filename" option is required');
  }

  const importsToTransformSet = new Set(importsToTransform);
  const functionsToTransformSet = new Set<FunctionKinds>(functionsToTransform);

  const parseResult = parseSync(filename, sourceCode, JS_EXTENSION_RE.test(filename) ? { lang: 'jsx' } : undefined);

  if (parseResult.errors.length > 0) {
    throw new Error(`Failed to parse "${filename}": ${parseResult.errors.map(e => e.message).join(', ')}`);
  }

  if (hasCSSExtractionDisableComment(parseResult)) {
    return { code: sourceCode, usedProcessing: false, usedVMForEvaluation: false };
  }

  if (parseResult.program.body.length > 0 && !parseResult.module.hasModuleSyntax) {
    throw new Error(
      `Transform error: "${filename}" is not an ES module. ` +
        `@griffel/transform only supports ES modules (files using import/export syntax).`,
    );
  }

  const magicString = new MagicString(sourceCode);
  const programAst = parseResult.program;

  // Quick bail-out: if no Griffel imports exist, skip the AST walk entirely
  const hasGriffelImports = parseResult.module.staticImports.some(
    si =>
      importsToTransformSet.has(si.moduleRequest.value) &&
      si.entries.some(
        e => e.importName.kind === 'Name' && functionsToTransformSet.has(e.importName.name as FunctionKinds),
      ),
  );

  if (!hasGriffelImports) {
    return { code: sourceCode, usedProcessing: false, usedVMForEvaluation: false };
  }

  const runtimeIdentifiers = extractCSS ? EXTRACTED_RUNTIME_IDENTIFIERS : INSERTING_RUNTIME_IDENTIFIERS;
  const inlineCSS = (cssRules: unknown) => (extractCSS ? '' : `, ${JSON.stringify(cssRules)}`);
  const styleCalls: StyleCall[] = [];

  // Per-call metadata inputs, filled by index during processing to preserve source order and
  // consumed by generateTransformMetadata(); one entry per style call.
  const processedStyleCalls: ProcessedStyleCall[] = [];

  let cssRulesByBucket: CSSRulesByBucket = {};

  // -----
  // Walk AST to collect style function calls using ScopeTracker for scope-aware import resolution

  const scopeTracker = new ScopeTracker();
  const matchedSpecifiers = new Map<number, { start: number; end: number; functionKind: FunctionKinds }>();

  walk(programAst, {
    scopeTracker,
    enter(node, parent) {
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier') {
        const declaration = scopeTracker.getDeclaration(node.callee.name) as ScopeTrackerImport | null;

        if (declaration?.type !== 'Import' || declaration.node.type !== 'ImportSpecifier') {
          return;
        }

        const importSource = declaration.importNode.source.value;

        if (!importsToTransformSet.has(importSource)) {
          return;
        }

        const imported = declaration.node.imported;

        if (imported.type !== 'Identifier') {
          return;
        }

        const importedName = imported.name;

        if (!functionsToTransformSet.has(importedName as FunctionKinds)) {
          return;
        }

        const functionKind = importedName as FunctionKinds;

        if (node.arguments.length !== 1) {
          throw new Error(
            `${functionKind}() function accepts only a single param, got ${node.arguments.length} in ${filename}`,
          );
        }

        // Track the import specifier for rewriting (deduped by node start position)
        matchedSpecifiers.set(declaration.node.start, {
          start: declaration.node.start,
          end: declaration.node.end,
          functionKind,
        });

        // Find the variable declarator to get the hook name
        let declaratorId = 'unknownHook';
        let current: Node | null = parent;

        while (current) {
          if (!current) {
            break;
          }

          if (current.type === 'VariableDeclarator' && current.id.type === 'Identifier') {
            declaratorId = current.id.name;
            break;
          }

          if ('parent' in current) {
            current = current.parent as Node | null;
            continue;
          }

          break;
        }

        const argument = node.arguments[0];

        styleCalls.push({
          declaratorId,
          functionKind,

          argumentStart: argument.start,
          argumentEnd: argument.end,
          argumentCode: sourceCode.slice(argument.start, argument.end),
          argumentNode: argument,

          callStart: node.start,
          callEnd: node.end,

          importId: node.callee.name,
        });
      }
    },
  });

  // If no style calls found, return original code
  if (styleCalls.length === 0) {
    return {
      code: sourceCode,
      usedProcessing: false,
      usedVMForEvaluation: false,
    };
  }

  // Process style calls - evaluate and transform
  const { evaluationResults, usedVMForEvaluation } = batchEvaluator(
    sourceCode,
    filename,
    styleCalls,
    evaluationRules,
    resolveModule,
    programAst,
    astEvaluationPlugins,
  );

  for (let i = styleCalls.length - 1; i >= 0; i--) {
    const styleCall = styleCalls[i];
    const evaluationResult = evaluationResults[i];

    switch (styleCall.functionKind) {
      case 'makeStyles':
        {
          const stylesBySlots = evaluationResult as Record<string, GriffelStyle>;
          const [classnamesMapping, resolvedCSSRules] = resolveStyleRulesForSlots(stylesBySlots, classNameHashSalt);
          const uniqueCSSRules = dedupeCSSRules(resolvedCSSRules);

          if (generateMetadata) {
            processedStyleCalls[i] = {
              styleCall,
              functionKind: 'makeStyles',
              css: { classnamesMapping, resolvedCSSRules },
            };
          }

          // Replace the function call arguments
          magicString.overwrite(
            styleCall.argumentStart,
            styleCall.argumentEnd,
            `${JSON.stringify(classnamesMapping)}${inlineCSS(uniqueCSSRules)}`,
          );
          cssRulesByBucket = concatCSSRulesByBucket(cssRulesByBucket, uniqueCSSRules);
        }

        break;

      case 'makeResetStyles':
        {
          const styles = evaluationResult as GriffelResetStyle;
          const [ltrClassName, rtlClassName, cssRules] = resolveResetStyleRules(styles, classNameHashSalt);

          if (generateMetadata) {
            processedStyleCalls[i] = { styleCall, functionKind: 'makeResetStyles', css: cssRules };
          }

          // Replace the function call arguments
          magicString.overwrite(
            styleCall.argumentStart,
            styleCall.argumentEnd,
            `${JSON.stringify(ltrClassName)}, ${JSON.stringify(rtlClassName)}${inlineCSS(cssRules)}`,
          );
          cssRulesByBucket = concatCSSRulesByBucket(
            cssRulesByBucket,
            Array.isArray(cssRules) ? { r: cssRules } : cssRules,
          );
        }
        break;

      case 'makeStaticStyles':
        {
          const styles = evaluationResult as GriffelStaticStyles | GriffelStaticStyles[];
          const stylesSet: GriffelStaticStyles[] = Array.isArray(styles) ? styles : [styles];
          const cssRules = resolveStaticStyleRules(stylesSet);

          if (generateMetadata) {
            processedStyleCalls[i] = { styleCall, functionKind: 'makeStaticStyles' };
          }

          // Replace the function call arguments with the resolved CSS rules bucket
          magicString.overwrite(styleCall.argumentStart, styleCall.argumentEnd, JSON.stringify({ d: cssRules }));
          cssRulesByBucket = concatCSSRulesByBucket(cssRulesByBucket, { d: cssRules });
        }
        break;
    }
  }

  // ---
  // Transform imports and function names

  for (const specifier of matchedSpecifiers.values()) {
    magicString.overwrite(specifier.start, specifier.end, runtimeIdentifiers[specifier.functionKind]);
  }

  // ---
  // Transform function call names

  for (const styleCall of styleCalls) {
    magicString.overwrite(
      styleCall.callStart,
      styleCall.callStart + styleCall.importId.length,
      runtimeIdentifiers[styleCall.functionKind],
    );
  }

  return {
    code: magicString.toString(),
    cssRulesByBucket,
    usedProcessing: true,
    usedVMForEvaluation,
    perfIssues,
    ...(generateMetadata && {
      metadata: generateTransformMetadata({
        source: sourceCode,
        program: programAst,
        comments: parseResult.comments,
        processedStyleCalls,
      }),
    }),
  };
}
