package main

import (
	"net/http"

	"example.com/shop/internal/handlers"
	"example.com/shop/internal/store"
)

func main() {
	s := store.New()
	http.ListenAndServe(":8080", handlers.New(s))
}
