CREATE TABLE "catalog_books" (
	"id" integer PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"author" text NOT NULL,
	"lang" text NOT NULL,
	"downloads" integer NOT NULL,
	"title_key" text NOT NULL,
	"search" "tsvector" NOT NULL
);
--> statement-breakpoint
CREATE INDEX "catalog_books_search_idx" ON "catalog_books" USING gin ("search");--> statement-breakpoint
CREATE INDEX "catalog_books_title_idx" ON "catalog_books" USING btree ("title_key");