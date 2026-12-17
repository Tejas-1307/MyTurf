import { StatusBar } from 'expo-status-bar'
import { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  Platform,
} from 'react-native'

const API_BASE =
  process.env.EXPO_PUBLIC_API_BASE_URL ||
  (Platform.OS === 'android' ? 'http://10.0.2.2:8000/api/v1' : 'http://localhost:8000/api/v1')
const TENANT_SLUG = process.env.EXPO_PUBLIC_TENANT_SLUG || 'kothrud-arena'

type PublicPart = { id: string; name: string; part_index: number }
type PublicSport = { id: string; name: string }
type PublicPricingRule = {
  sport_id: string | null
  price_mode: 'HOURLY' | 'DAILY'
  hourly_rate: number
  daily_rate: number | null
  currency: string
}
type PublicGround = {
  id: string
  venue_id: string
  name: string
  parts: PublicPart[]
  sports: PublicSport[]
  pricing_rules: PublicPricingRule[]
}
type PublicSlot = { start_time: string; end_time: string; status: string }
type TenantData = {
  tenant: { id: string; name: string; currency: string }
  grounds: PublicGround[]
}
type Quote = {
  price_mode: 'HOURLY' | 'DAILY'
  hours: number
  days: number
  parts: number
  total_amount: number
  currency: string
}
type BookingResult = { reference: string; final_amount: number }

function localDateString(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function addDays(dateString: string, days: number) {
  const [year, month, day] = dateString.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  date.setDate(date.getDate() + days)
  return localDateString(date)
}

async function responseError(response: Response, fallback: string) {
  try {
    const body = await response.json()
    const detail = body?.detail
    return typeof detail === 'string' ? detail : detail?.message || fallback
  } catch {
    return fallback
  }
}

function Choice({
  label,
  selected,
  disabled,
  onPress,
}: {
  label: string
  selected?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected), disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected, disabled && styles.choiceDisabled]}
    >
      <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text>
    </Pressable>
  )
}

export default function App() {
  const [tenantData, setTenantData] = useState<TenantData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [groundId, setGroundId] = useState('')
  const [sportId, setSportId] = useState('')
  const [partIds, setPartIds] = useState<string[]>([])
  const [targetDate, setTargetDate] = useState(() => localDateString(new Date()))
  const [slots, setSlots] = useState<PublicSlot[]>([])
  const [availabilityVersion, setAvailabilityVersion] = useState(0)
  const [availabilityLoading, setAvailabilityLoading] = useState(false)
  const [availabilityError, setAvailabilityError] = useState('')
  const [selectedSlot, setSelectedSlot] = useState<PublicSlot | null>(null)
  const [durationHours, setDurationHours] = useState(1)
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [bookingError, setBookingError] = useState('')
  const [bookingLoading, setBookingLoading] = useState(false)
  const [confirmed, setConfirmed] = useState<BookingResult | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setIsLoading(true)
    fetch(`${API_BASE}/public/tenants/${TENANT_SLUG}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response, 'Could not load this turf'))
        return (await response.json()) as TenantData
      })
      .then((data) => {
        setTenantData(data)
        setGroundId(data.grounds[0]?.id || '')
      })
      .catch((error: Error) => {
        if (error.name !== 'AbortError') setLoadError(error.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  const ground = tenantData?.grounds.find((item) => item.id === groundId)
  const activeSportId = sportId || ground?.sports[0]?.id || ''
  const activePricingRule =
    ground?.pricing_rules.find((rule) => rule.sport_id === activeSportId) ||
    ground?.pricing_rules.find((rule) => rule.sport_id === null) ||
    ground?.pricing_rules[0]
  const priceMode = activePricingRule?.price_mode || 'HOURLY'
  const selectedSlotIndex = selectedSlot
    ? slots.findIndex((slot) => slot.start_time === selectedSlot.start_time)
    : -1
  const selectedRange =
    selectedSlotIndex >= 0
      ? priceMode === 'DAILY'
        ? selectedSlotIndex === 0 ? slots : []
        : slots.slice(selectedSlotIndex, selectedSlotIndex + durationHours)
      : []
  const selectionAvailable =
    selectedRange.length > 0 &&
    (priceMode === 'DAILY' || selectedRange.length === durationHours) &&
    selectedRange.every((slot) => slot.status === 'AVAILABLE')
  const fullDayAvailable = slots.length > 0 && slots.every((slot) => slot.status === 'AVAILABLE')
  const selectedEndTime = selectionAvailable ? selectedRange[selectedRange.length - 1].end_time : ''

  useEffect(() => {
    if (!tenantData || !groundId) return
    const controller = new AbortController()
    const params = new URLSearchParams({
      tenant_id: tenantData.tenant.id,
      ground_id: groundId,
      target_date: targetDate,
    })
    partIds.forEach((id) => params.append('part_ids', id))
    setAvailabilityLoading(true)
    setAvailabilityError('')
    fetch(`${API_BASE}/availability?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response, 'Could not load availability'))
        return response.json()
      })
      .then((data: { slots: PublicSlot[] }) => setSlots(data.slots))
      .catch((error: Error) => {
        if (error.name !== 'AbortError') {
          setSlots([])
          setAvailabilityError(error.message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setAvailabilityLoading(false)
      })
    return () => controller.abort()
  }, [tenantData, groundId, targetDate, partIds, availabilityVersion])

  useEffect(() => {
    if (!tenantData || !groundId || !selectedSlot || !selectionAvailable) {
      setQuote(null)
      setQuoteError('')
      return
    }
    const controller = new AbortController()
    setQuoteLoading(true)
    setQuoteError('')
    fetch(`${API_BASE}/bookings/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        tenant_id: tenantData.tenant.id,
        ground_id: groundId,
        sport_id: activeSportId || null,
        part_ids: partIds,
        start_time: selectedSlot.start_time,
        end_time: selectedEndTime,
      }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response, 'Could not calculate the price'))
        return (await response.json()) as Quote
      })
      .then(setQuote)
      .catch((error: Error) => {
        if (error.name !== 'AbortError') {
          setQuote(null)
          setQuoteError(error.message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setQuoteLoading(false)
      })
    return () => controller.abort()
  }, [
    tenantData,
    groundId,
    activeSportId,
    partIds,
    selectedSlot?.start_time,
    selectedEndTime,
    selectionAvailable,
  ])

  const currencyFormatter = useMemo(
    () =>
      new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: quote?.currency || tenantData?.tenant.currency || 'INR',
        maximumFractionDigits: 2,
      }),
    [quote?.currency, tenantData?.tenant.currency],
  )

  async function bookSlot() {
    if (!tenantData || !ground || !selectedSlot || !selectionAvailable || !quote) return
    if (!customerName.trim() || !customerPhone.trim()) {
      setBookingError('Enter your name and mobile number to continue.')
      return
    }
    setBookingLoading(true)
    setBookingError('')
    try {
      const response = await fetch(`${API_BASE}/public/bookings/self-book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: tenantData.tenant.id,
          venue_id: ground.venue_id,
          ground_id: ground.id,
          part_ids: partIds,
          sport_id: activeSportId || null,
          start_time: selectedSlot.start_time,
          end_time: selectedEndTime,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          customer_email: customerEmail.trim() || null,
          source: 'MOBILE',
        }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Booking failed. Please try again.'))
      const result = await response.json()
      setConfirmed({ reference: result.reference, final_amount: result.final_amount })
      setSelectedSlot(null)
      setAvailabilityVersion((version) => version + 1)
    } catch (error) {
      setBookingError(error instanceof Error ? error.message : 'Booking failed. Please try again.')
    } finally {
      setBookingLoading(false)
    }
  }

  function resetBooking() {
    setConfirmed(null)
    setSelectedSlot(null)
    setCustomerName('')
    setCustomerPhone('')
    setCustomerEmail('')
    setBookingError('')
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.brand}>MYTURF</Text>
        <Text style={styles.headerTitle}>{tenantData?.tenant.name || 'Book a turf'}</Text>
        <Text style={styles.headerSubtitle}>Find a slot and reserve your game</Text>
      </View>
      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color="#315c43" />
          <Text style={styles.muted}>Loading turf details...</Text>
        </View>
      ) : loadError ? (
        <View style={styles.centered}>
          <Text style={styles.error}>{loadError}</Text>
          <Text style={styles.muted}>Check your API address and try again.</Text>
        </View>
      ) : confirmed ? (
        <View style={styles.confirmation}>
          <Text style={styles.confirmationIcon}>✓</Text>
          <Text style={styles.title}>Booking confirmed</Text>
          <Text style={styles.muted}>Reference: {confirmed.reference}</Text>
          <Text style={styles.amount}>
            {currencyFormatter.format(confirmed.final_amount)} · Pay at the venue
          </Text>
          <Pressable accessibilityRole="button" onPress={resetBooking} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Book another slot</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {!ground && <Text style={styles.error}>No active grounds are available for this turf.</Text>}

          {!!ground && (
            <>
              <Text style={styles.sectionTitle}>Choose a ground</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.choices}>
                {tenantData?.grounds.map((item) => (
                  <Choice
                    key={item.id}
                    label={item.name}
                    selected={item.id === groundId}
                    onPress={() => {
                      setGroundId(item.id)
                      setSportId('')
                      setPartIds([])
                      setSelectedSlot(null)
                    }}
                  />
                ))}
              </ScrollView>

              {ground.sports.length > 0 && (
                <>
                  <Text style={styles.sectionTitle}>Sport</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.choices}>
                    {ground.sports.map((sport) => (
                      <Choice
                        key={sport.id}
                        label={sport.name}
                        selected={sport.id === activeSportId}
                        onPress={() => {
                          setSportId(sport.id)
                          setSelectedSlot(null)
                        }}
                      />
                    ))}
                  </ScrollView>
                </>
              )}

              {ground.parts.length > 0 && (
                <>
                  <Text style={styles.sectionTitle}>Playing area</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.choices}>
                    <Choice
                      label="Whole ground"
                      selected={partIds.length === 0}
                      onPress={() => {
                        setPartIds([])
                        setSelectedSlot(null)
                      }}
                    />
                    {ground.parts.map((part) => {
                      const selected = partIds.includes(part.id)
                      return (
                        <Choice
                          key={part.id}
                          label={part.name}
                          selected={selected}
                          onPress={() => {
                            setPartIds((current) =>
                              selected ? current.filter((id) => id !== part.id) : [...current, part.id],
                            )
                            setSelectedSlot(null)
                          }}
                        />
                      )
                    })}
                  </ScrollView>
                </>
              )}

              <View style={styles.dateHeader}>
                <Text style={styles.sectionTitle}>Choose a date</Text>
                <View style={styles.dateControls}>
                  <Pressable
                    accessibilityLabel="Previous day"
                    onPress={() => {
                      setTargetDate((value) => addDays(value, -1))
                      setSelectedSlot(null)
                    }}
                    style={styles.dateButton}
                  >
                    <Text style={styles.dateButtonText}>‹</Text>
                  </Pressable>
                  <TextInput
                    accessibilityLabel="Booking date"
                    value={targetDate}
                    onChangeText={(value) => {
                      setTargetDate(value)
                      setSelectedSlot(null)
                    }}
                    placeholder="YYYY-MM-DD"
                    autoCapitalize="none"
                    style={styles.dateInput}
                  />
                  <Pressable
                    accessibilityLabel="Next day"
                    onPress={() => {
                      setTargetDate((value) => addDays(value, 1))
                      setSelectedSlot(null)
                    }}
                    style={styles.dateButton}
                  >
                    <Text style={styles.dateButtonText}>›</Text>
                  </Pressable>
                </View>
              </View>

              <Text style={styles.sectionTitle}>Available times</Text>
              {availabilityLoading ? (
                <ActivityIndicator color="#315c43" style={styles.inlineLoader} />
              ) : availabilityError ? (
                <Text style={styles.error}>{availabilityError}</Text>
              ) : slots.length === 0 ? (
                <Text style={styles.muted}>No times found. Check the date format or try another day.</Text>
              ) : priceMode === 'DAILY' ? (
                <Choice
                  label={fullDayAvailable ? `Book full day · ${targetDate}` : 'Full day unavailable'}
                  selected={Boolean(selectedSlot)}
                  disabled={!fullDayAvailable}
                  onPress={() => {
                    setSelectedSlot(fullDayAvailable ? slots[0] : null)
                    setBookingError('')
                  }}
                />
              ) : (
                <View style={styles.slotGrid}>
                  {slots.map((slot) => (
                    <Choice
                      key={slot.start_time}
                      label={`${slot.start_time.slice(11, 16)}  ${
                        slot.status === 'AVAILABLE' ? '' : slot.status.replaceAll('_', ' ').toLowerCase()
                      }`}
                      selected={selectedSlot?.start_time === slot.start_time}
                      disabled={slot.status !== 'AVAILABLE'}
                      onPress={() => {
                        setSelectedSlot(slot)
                        setBookingError('')
                      }}
                    />
                  ))}
                </View>
              )}

              {selectedSlot && (
                <View style={styles.bookingCard}>
                  <Text style={styles.sectionTitle}>Your booking</Text>
                  {priceMode === 'HOURLY' && (
                    <>
                      <Text style={styles.fieldLabel}>Duration</Text>
                      <View style={styles.choices}>
                        {[1, 2, 3, 4, 5, 6].map((hours) => (
                          <Choice
                            key={hours}
                            label={`${hours}h`}
                            selected={durationHours === hours}
                            onPress={() => setDurationHours(hours)}
                          />
                        ))}
                      </View>
                    </>
                  )}
                  {!selectionAvailable && (
                    <Text style={styles.error}>That full duration is not available. Choose a shorter time.</Text>
                  )}
                  {quoteLoading ? (
                    <ActivityIndicator color="#315c43" style={styles.inlineLoader} />
                  ) : quoteError ? (
                    <Text style={styles.error}>{quoteError}</Text>
                  ) : quote ? (
                    <Text style={styles.amount}>
                      {quote.price_mode === 'DAILY'
                        ? `${quote.days} day${quote.days === 1 ? '' : 's'} · ${quote.parts} part${quote.parts === 1 ? '' : 's'}`
                        : `${quote.hours} hour${quote.hours === 1 ? '' : 's'} · ${quote.parts} part${quote.parts === 1 ? '' : 's'}`}
                      {' · '}{currencyFormatter.format(quote.total_amount)}
                    </Text>
                  ) : null}

                  <TextInput
                    accessibilityLabel="Your name"
                    placeholder="Your name"
                    value={customerName}
                    onChangeText={setCustomerName}
                    autoComplete="name"
                    style={styles.input}
                  />
                  <TextInput
                    accessibilityLabel="Mobile number"
                    placeholder="Mobile number"
                    value={customerPhone}
                    onChangeText={setCustomerPhone}
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    style={styles.input}
                  />
                  <TextInput
                    accessibilityLabel="Email (optional)"
                    placeholder="Email (optional)"
                    value={customerEmail}
                    onChangeText={setCustomerEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoComplete="email"
                    style={styles.input}
                  />
                  {!!bookingError && <Text style={styles.error}>{bookingError}</Text>}
                  <Pressable
                    accessibilityRole="button"
                    disabled={bookingLoading || !selectionAvailable || quoteLoading || !quote}
                    onPress={bookSlot}
                    style={[
                      styles.primaryButton,
                      (bookingLoading || !selectionAvailable || quoteLoading || !quote) && styles.buttonDisabled,
                    ]}
                  >
                    <Text style={styles.primaryButtonText}>
                      {bookingLoading ? 'Booking...' : 'Confirm booking'}
                    </Text>
                  </Pressable>
                  <Text style={styles.payNote}>Payment is collected at the venue.</Text>
                </View>
              )}
            </>
          )}
        </ScrollView>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f8f5' },
  header: { backgroundColor: '#173c2a', paddingHorizontal: 20, paddingTop: 54, paddingBottom: 22 },
  brand: { color: '#b8d2a8', fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  headerTitle: { color: '#ffffff', fontSize: 24, fontWeight: '700', marginTop: 8 },
  headerSubtitle: { color: '#d3dfd1', fontSize: 14, marginTop: 4 },
  content: { padding: 18, paddingBottom: 40 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12 },
  confirmation: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 14 },
  confirmationIcon: {
    backgroundColor: '#e5f0df',
    color: '#315c43',
    fontSize: 36,
    fontWeight: '700',
    width: 72,
    height: 72,
    textAlign: 'center',
    textAlignVertical: 'center',
    borderRadius: 40,
    overflow: 'hidden',
  },
  title: { color: '#1e3528', fontSize: 22, fontWeight: '700' },
  sectionTitle: { color: '#263b2e', fontSize: 16, fontWeight: '700', marginTop: 18, marginBottom: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    backgroundColor: '#ffffff',
    borderColor: '#d7dfd4',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 10,
    marginRight: 8,
    marginBottom: 8,
  },
  choiceSelected: { backgroundColor: '#315c43', borderColor: '#315c43' },
  choiceDisabled: { opacity: 0.45 },
  choiceText: { color: '#35463a', fontSize: 13, textTransform: 'capitalize' },
  choiceTextSelected: { color: '#ffffff', fontWeight: '600' },
  dateHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  dateControls: { flexDirection: 'row', alignItems: 'center' },
  dateButton: { width: 34, height: 38, justifyContent: 'center', alignItems: 'center' },
  dateButtonText: { color: '#315c43', fontSize: 26 },
  dateInput: {
    backgroundColor: '#ffffff',
    borderColor: '#d7dfd4',
    borderWidth: 1,
    borderRadius: 8,
    color: '#263b2e',
    paddingHorizontal: 8,
    paddingVertical: 7,
    width: 112,
    textAlign: 'center',
  },
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 2 },
  inlineLoader: { marginVertical: 14 },
  bookingCard: {
    backgroundColor: '#ffffff',
    borderColor: '#e0e6dc',
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginTop: 18,
  },
  fieldLabel: { color: '#69766d', fontSize: 12, marginBottom: 8 },
  input: {
    backgroundColor: '#ffffff',
    borderColor: '#d7dfd4',
    borderWidth: 1,
    borderRadius: 9,
    color: '#263b2e',
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginTop: 10,
  },
  amount: { color: '#1f4a32', fontSize: 16, fontWeight: '700', marginTop: 10, marginBottom: 8 },
  muted: { color: '#69766d', fontSize: 14, textAlign: 'center' },
  error: { color: '#a03232', fontSize: 13, marginVertical: 6 },
  primaryButton: {
    backgroundColor: '#315c43',
    borderRadius: 10,
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 18,
    marginTop: 14,
  },
  primaryButtonText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  buttonDisabled: { opacity: 0.5 },
  payNote: { color: '#69766d', fontSize: 12, textAlign: 'center', marginTop: 10 },
})
