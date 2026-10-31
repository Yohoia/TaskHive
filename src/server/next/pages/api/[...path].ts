// Next owns API routing; keep domain logic in the local server module.
import { handleApi } from '../../../api';
export const config = { api: { bodyParser: false, responseLimit: false, externalResolver: true } };
export default handleApi;
