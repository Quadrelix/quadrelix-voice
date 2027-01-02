// BillItemEditor.js — one bill line, open for correction inside the item list.
//
// Name, quantity, rate and amount. Rate and amount are two views of the same
// price: typing one works out the other, because a shopkeeper thinks in either
// ("₹45 a kilo" or "₹12 for all of it"). Only what changed is sent.

import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useI18n } from '../services/i18n';
import { colors, shadow } from '../theme';

const PLAIN_NUMBER = /^(\d+(\.\d*)?|\.\d+)$/;

// The typed number, or null when it is blank or not a number.
function read(text) {
  const value = text.trim();
  return PLAIN_NUMBER.test(value) ? Number(value) : null;
}

const show = (n, decimals) => (n == null ? '' : String(Number(n.toFixed(decimals))));

export default function BillItemEditor({ item, saving, error, onSave, onDelete, onCancel }) {
  const { t } = useI18n();
  const [name, setName] = useState(item.product_name);
  const [quantity, setQuantity] = useState(show(item.quantity, 3));
  const [rate, setRate] = useState(show(item.price, 4));
  const [amount, setAmount] = useState(show(item.line_total, 2));
  // Which of rate / amount the shopkeeper typed last; that one stays put when the
  // quantity changes.
  const [typed, setTyped] = useState(null);
  const [problem, setProblem] = useState(null);

  function changeQuantity(text) {
    setQuantity(text);
    setProblem(null);
    const q = read(text);
    if (!q) return;
    if (typed === 'amount') setRate(show(perUnit(read(amount), q), 4));
    else setAmount(show(times(read(rate), q), 2));
  }

  function changeRate(text) {
    setRate(text);
    setTyped('rate');
    setProblem(null);
    setAmount(show(times(read(text), read(quantity)), 2));
  }

  function changeAmount(text) {
    setAmount(text);
    setTyped('amount');
    setProblem(null);
    setRate(show(perUnit(read(text), read(quantity)), 4));
  }

  function step(by) {
    const next = Math.round(((read(quantity) ?? 0) + by) * 1000) / 1000;
    if (next > 0) changeQuantity(String(next));
  }

  function save() {
    const cleanName = name.replace(/\s+/g, ' ').trim();
    if (!cleanName) { setProblem(t('handsfree.editBadName')); return; }

    const q = read(quantity);
    const priceText = typed === 'amount' ? amount : rate;
    const price = read(priceText);
    // A price nobody said yet may stay open; one that was there may not vanish.
    const stillNoPrice = item.price == null && !priceText.trim();
    if (!q || (price == null && !stillNoPrice)) { setProblem(t('products.badNumber')); return; }

    const patch = {};
    if (cleanName !== item.product_name) patch.name = cleanName;
    if (q !== item.quantity) patch.quantity = q;
    if (typed === 'amount' && !stillNoPrice) patch.line_total = price;
    if (typed === 'rate' && !stillNoPrice) patch.price = price;
    if (Object.keys(patch).length) onSave(patch);
    else onCancel();
  }

  const message = problem || error;

  return (
    <View style={s.card}>
      <Text style={s.label}>{t('handsfree.itemName')}</Text>
      <TextInput
        style={s.input}
        value={name}
        onChangeText={(v) => { setName(v); setProblem(null); }}
        maxLength={80}
        editable={!saving}
        accessibilityLabel={t('handsfree.itemName')}
      />

      <View style={s.row}>
        <View style={s.quantityCol}>
          <Text style={s.label} numberOfLines={1}>
            {t('handsfree.itemQty')}{item.unit ? ` (${item.unit})` : ''}
          </Text>
          <View style={s.stepper}>
            <TouchableOpacity style={s.step} onPress={() => step(-1)} disabled={saving} accessibilityLabel={t('handsfree.qtyLess')}>
              <Ionicons name="remove" size={20} color={colors.primary} />
            </TouchableOpacity>
            <TextInput
              style={s.quantity}
              value={quantity}
              onChangeText={changeQuantity}
              keyboardType="decimal-pad"
              selectTextOnFocus
              editable={!saving}
              accessibilityLabel={t('handsfree.itemQty')}
            />
            <TouchableOpacity style={s.step} onPress={() => step(1)} disabled={saving} accessibilityLabel={t('handsfree.qtyMore')}>
              <Ionicons name="add" size={20} color={colors.primary} />
            </TouchableOpacity>
          </View>
        </View>
        <View style={s.moneyCol}>
          <Text style={s.label} numberOfLines={1}>{t('handsfree.itemRate')}</Text>
          <TextInput
            style={s.input}
            value={rate}
            onChangeText={changeRate}
            keyboardType="decimal-pad"
            selectTextOnFocus
            editable={!saving}
            accessibilityLabel={t('handsfree.itemRate')}
          />
        </View>
        <View style={s.moneyCol}>
          <Text style={s.label} numberOfLines={1}>{t('handsfree.itemAmount')}</Text>
          <TextInput
            style={s.input}
            value={amount}
            onChangeText={changeAmount}
            keyboardType="decimal-pad"
            selectTextOnFocus
            editable={!saving}
            accessibilityLabel={t('handsfree.itemAmount')}
          />
        </View>
      </View>

      {!!message && <Text style={s.error}>{message}</Text>}

      <View style={s.buttons}>
        <TouchableOpacity style={s.delete} onPress={onDelete} disabled={saving}>
          <Ionicons name="trash-outline" size={18} color={colors.red} />
          <Text style={s.deleteText}>{t('common.delete')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.cancel} onPress={onCancel} disabled={saving}>
          <Text style={s.cancelText}>{t('common.cancel')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.save} onPress={save} disabled={saving}>
          {saving
            ? <ActivityIndicator size="small" color="#fff" />
            : <Text style={s.saveText}>{t('common.save')}</Text>}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const times = (price, q) => (price == null || !q ? null : price * q);
const perUnit = (total, q) => (total == null || !q ? null : total / q);

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.card, borderRadius: 14, padding: 12, marginBottom: 8,
    borderWidth: 1.5, borderColor: colors.primary, ...shadow,
  },
  label: { color: colors.sub, fontSize: 12, fontWeight: '600', marginBottom: 4 },
  input: {
    minHeight: 44, borderWidth: 1, borderColor: colors.line, borderRadius: 10,
    paddingHorizontal: 10, paddingVertical: 8, fontSize: 16, color: colors.text, backgroundColor: colors.bg,
  },
  row: { flexDirection: 'row', marginTop: 10 },
  quantityCol: { flex: 1.5 },
  moneyCol: { flex: 1, marginLeft: 8 },
  stepper: {
    flexDirection: 'row', alignItems: 'center', minHeight: 44,
    borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.bg,
  },
  step: { width: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  quantity: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: colors.text, padding: 0 },
  error: { color: colors.red, fontSize: 13, marginTop: 8, lineHeight: 18 },
  buttons: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  delete: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingRight: 12, flex: 1 },
  deleteText: { color: colors.red, fontSize: 14, fontWeight: '700', marginLeft: 6 },
  cancel: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  cancelText: { color: colors.sub, fontSize: 14, fontWeight: '700' },
  save: {
    minHeight: 44, minWidth: 88, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 18, borderRadius: 12, backgroundColor: colors.primary,
  },
  saveText: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
