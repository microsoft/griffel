import { makeStyles } from '@griffel/react';
import { color } from '@/tokens';
import { backgroundColor } from '@/theme/colors';

export const useStyles = makeStyles({
  root: { color, backgroundColor },
});
