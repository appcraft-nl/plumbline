package handlers

import (
	"net/http"

	"example.com/shop/internal/model"
	"example.com/shop/internal/store"
)

func New(s *store.Store) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Save(model.Order{ID: r.URL.Path})
	})
}
