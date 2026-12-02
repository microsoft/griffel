'use client';

import { makeStyles } from '@griffel/react';
import background from './images/background.svg';

const useClasses = makeStyles({
  root: {
    // "background" is an object in Next.js
    backgroundImage: `url(${/** @type {any} */ (background).src})`,
  },
});

export function ComponentWithAsset() {
  return <div className={useClasses().root} />;
}
