// Next owns API routing; keep domain logic in the local server module. Next drops any query key
// named like the catch-all param before handleApi reads req.url, so the param name must not be one
// the client sends (`?path=` on /file, /download and /diff/file).
import { handleApi } from '../../../api';
export const config = { api: { bodyParser: false, responseLimit: false, externalResolver: true } };
export default handleApi;
