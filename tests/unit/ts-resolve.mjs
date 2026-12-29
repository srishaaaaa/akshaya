// Lets the unit tests load lib files that import each other without the ".ts" ending.
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    if (/^\.{1,2}\//.test(specifier) && !/\.[a-z]+$/i.test(specifier)) {
      try {
        return next(`${specifier}.ts`, context);
      } catch {
        /* not a .ts file: resolve it as written */
      }
    }
    return next(specifier, context);
  },
});
