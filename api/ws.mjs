// Introduces phones to the TV. After that they talk directly, or through here if their network won't allow it.
import { serve } from '../phone-link/server/index.mjs';

export default serve({ prefix: 'library' });
