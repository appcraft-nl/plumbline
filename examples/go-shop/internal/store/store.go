package store

import "example.com/shop/internal/model"

type Store struct{ orders []model.Order }

func New() *Store { return &Store{} }

func (s *Store) Save(o model.Order) { s.orders = append(s.orders, o) }
