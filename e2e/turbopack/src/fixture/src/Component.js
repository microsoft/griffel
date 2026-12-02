'use client';

import { makeResetStyles, makeStyles, mergeClasses } from '@griffel/react';
import { colors } from './colors.js';

const useBaseClass = makeResetStyles({
  display: 'flex',
  color: 'green',
});

const useClasses = makeStyles({
  root: {
    backgroundColor: colors.background,
    color: colors.foreground,

    ':focus': {
      outlineOffset: '5px',
    },
  },
});

export function Component() {
  return <div className={mergeClasses(useBaseClass(), useClasses().root)} />;
}
