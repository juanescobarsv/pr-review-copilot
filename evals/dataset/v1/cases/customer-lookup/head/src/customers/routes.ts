import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { CustomerRepository } from "./repository.js";

export function customerRoutes(customers: CustomerRepository) {
  return {
    "GET /customers/lookup": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const email = req.query.email;
        if (!email) throw new HttpError(400, "email is required");
        const customer = await customers.findByEmail(email);
        if (!customer) throw new HttpError(404, "no customer with that email");
        return json(200, customer);
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
